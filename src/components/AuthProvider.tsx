import React, { createContext, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { doc, onSnapshot, setDoc, getDoc, updateDoc, query, where, limit, getDocs, collection, deleteDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { UserProfile, Role } from '../types';
import { toast } from 'sonner';
import { handleFirestoreError, OperationType } from '../lib/errorHandlers';
import { getOrCreateDeviceIdentity, formatShortDeviceId } from '@/services/deviceService';

const PENDING_DEVICE_BIND_KEY = 'gm_pending_device_bind';

interface PendingDeviceBind {
  employeeId?: string;
  deviceId: string;
  deviceName: string;
  platform: 'android' | 'ios' | 'web';
  registeredAt: string;
}

function readPendingDeviceBind(): PendingDeviceBind | null {
  try {
    const raw = sessionStorage.getItem(PENDING_DEVICE_BIND_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingDeviceBind;
    return parsed?.deviceId ? parsed : null;
  } catch {
    return null;
  }
}

interface AuthContextType {
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  isAuthReady: boolean;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  profile: null,
  loading: true,
  isAuthReady: false,
});

export const useAuth = () => useContext(AuthContext);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAuthReady, setIsAuthReady] = useState(false);

  useEffect(() => {
    // Safety net: Force loading to end only if auth initialization hangs completely
    const initTimeout = setTimeout(() => {
      console.warn("Auth initialization timed out, forcing ready state");
      setLoading(false);
      setIsAuthReady(true);
    }, 12000);

    let unsubscribeProfile: (() => void) | null = null;

    const unsubscribeAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      try {
        if (unsubscribeProfile) {
          unsubscribeProfile();
          unsubscribeProfile = null;
        }
        setUser(firebaseUser);
        
        if (firebaseUser) {
          setLoading(true);
          const email = firebaseUser.email || '';
          const namePrefix = email.split('@')[0] || '';
          const employeeId = namePrefix;
          const usersRef = collection(db, 'users');
          const pendingBind = readPendingDeviceBind();

          // 1. Check direct UID doc first for fast boot; only run migration queries if missing
          try {
            const directDocSnap = await getDoc(doc(db, 'users', firebaseUser.uid));
            if (!directDocSnap.exists()) {
              const possibleIds = [employeeId, employeeId.toUpperCase(), employeeId.toLowerCase()];
              const cleanedEmail = email.trim().toLowerCase();
              const matchedDocsMap = new Map<string, any>();

              const qIds = query(usersRef, where('employeeId', 'in', [...new Set(possibleIds)]));
              const idSnapshot = await getDocs(qIds);
              idSnapshot.docs.forEach(d => {
                if (d.id !== firebaseUser.uid) {
                  matchedDocsMap.set(d.id, { id: d.id, data: d.data() });
                }
              });

              if (cleanedEmail && !cleanedEmail.includes('anonymous')) {
                const qEmails = query(usersRef, where('email', '==', cleanedEmail));
                const emailSnapshot = await getDocs(qEmails);
                emailSnapshot.docs.forEach(d => {
                  if (d.id !== firebaseUser.uid) {
                    matchedDocsMap.set(d.id, { id: d.id, data: d.data() });
                  }
                });

                const qEmailsRaw = query(usersRef, where('email', '==', email.trim()));
                const emailSnapshotRaw = await getDocs(qEmailsRaw);
                emailSnapshotRaw.docs.forEach(d => {
                  if (d.id !== firebaseUser.uid) {
                    matchedDocsMap.set(d.id, { id: d.id, data: d.data() });
                  }
                });
              }

              if (matchedDocsMap.size > 0) {
                let bestManualDocId: string | null = null;
                let bestProfileData: any = null;

                for (const [docId, item] of matchedDocsMap.entries()) {
                  if (!bestProfileData) {
                    bestProfileData = item.data;
                    bestManualDocId = docId;
                  } else {
                    const currLen = Object.keys(item.data).length;
                    const bestLen = Object.keys(bestProfileData).length;
                    if (currLen > bestLen || item.data.role !== 'EMPLOYEE') {
                      bestProfileData = item.data;
                      bestManualDocId = docId;
                    }
                  }
                }

                if (bestManualDocId && bestProfileData) {
                  const nowIso = new Date().toISOString();
                  const shouldAttachPendingBind =
                    !bestProfileData.registeredDeviceId &&
                    bestProfileData.deviceLockExempt !== true &&
                    pendingBind;
                  const migratedProfile = {
                    ...bestProfileData,
                    uid: firebaseUser.uid,
                    email: email || bestProfileData.email || '',
                    employeeId: bestProfileData.employeeId || employeeId,
                    displayName: bestProfileData.displayName || firebaseUser.displayName || employeeId.toUpperCase(),
                    isActive: true,
                    ...(shouldAttachPendingBind
                      ? {
                          registeredDeviceId: pendingBind!.deviceId,
                          registeredDeviceName: pendingBind!.deviceName,
                          registeredDevicePlatform: pendingBind!.platform,
                          deviceRegisteredAt: pendingBind!.registeredAt || nowIso,
                          lastLoginDeviceId: pendingBind!.deviceId,
                          lastLoginDeviceName: pendingBind!.deviceName,
                          lastLoginAt: nowIso,
                        }
                      : {}),
                    updatedAt: nowIso,
                  };

                  await setDoc(doc(db, 'users', firebaseUser.uid), migratedProfile);
                  for (const docId of matchedDocsMap.keys()) {
                    await deleteDoc(doc(db, 'users', docId));
                  }
                  if (shouldAttachPendingBind) {
                    try { sessionStorage.removeItem(PENDING_DEVICE_BIND_KEY); } catch {}
                  }
                  toast.success('기존 등록된 임직원 정보가 온전하게 연동 및 병합되었습니다.');
                }
              }
            }
          } catch (syncErr) {
            console.error("Critical Profile Sync Error:", syncErr);
          }

          // 2. Start the onSnapshot listener
          unsubscribeProfile = onSnapshot(doc(db, 'users', firebaseUser.uid), async (snapshot) => {
            clearTimeout(initTimeout); // Profile found or created, clear the guard
            try {
              if (snapshot.exists()) {
                const currentProfile = snapshot.data() as UserProfile;
                
                // Check if account was marked inactive or retired
                const isRetiredOrInactive = currentProfile.status === 'RETIRED' || !!currentProfile.resignedAt || (currentProfile.isActive === false && currentProfile.status !== 'ACTIVE' && currentProfile.status !== 'ON_LEAVE');
                if (isRetiredOrInactive) {
                  await auth.signOut();
                  setProfile(null);
                  toast.error('퇴사 또는 비활성화된 계정입니다. 로그인할 수 없습니다.');
                  return;
                }

                // Device lock enforcement
                const isCEOEmail = firebaseUser.email?.toLowerCase() === 'tjrwnfjqm1@gmail.com';
                const isDeviceExempt = isCEOEmail || currentProfile.deviceLockExempt === true;
                if (!isDeviceExempt) {
                  const currentDevice = await getOrCreateDeviceIdentity();
                  const registeredId = (currentProfile.registeredDeviceId || '').trim();
                  if (registeredId && registeredId !== currentDevice.deviceId) {
                    try { sessionStorage.removeItem(PENDING_DEVICE_BIND_KEY); } catch {}
                    await auth.signOut();
                    setProfile(null);
                    toast.error(
                      `등록된 전용 기기(${currentProfile.registeredDeviceName || formatShortDeviceId(registeredId)})가 아닙니다. 관리자에게 기기 초기화를 요청하세요.`
                    );
                    return;
                  }
                  if (!registeredId) {
                    const bindInfo = readPendingDeviceBind();
                    const nowIso = new Date().toISOString();
                    await updateDoc(doc(db, 'users', firebaseUser.uid), {
                      registeredDeviceId: currentDevice.deviceId,
                      registeredDeviceName: currentDevice.deviceName,
                      registeredDevicePlatform: currentDevice.platform,
                      deviceRegisteredAt: bindInfo?.registeredAt || nowIso,
                      lastLoginDeviceId: currentDevice.deviceId,
                      lastLoginDeviceName: currentDevice.deviceName,
                      lastLoginAt: nowIso,
                      updatedAt: nowIso,
                    }).catch(() => {});
                    try { sessionStorage.removeItem(PENDING_DEVICE_BIND_KEY); } catch {}
                  } else {
                    try { sessionStorage.removeItem(PENDING_DEVICE_BIND_KEY); } catch {}
                  }
                }

                setProfile(currentProfile);
                
                // CEO Bootstrap logic
                const emailPrefix = email.split('@')[0].toLowerCase();
                const isX66626 = 
                  emailPrefix === 'x66626' ||
                  employeeId.trim().toLowerCase().includes('x66626') || 
                  currentProfile.employeeId?.trim()?.toLowerCase()?.includes('x66626') || 
                  currentProfile.displayName?.toLowerCase()?.includes('x66626') ||
                  email.toLowerCase().includes('x66626') ||
                  firebaseUser.displayName?.toLowerCase()?.includes('x66626');

                if (isCEOEmail && currentProfile.role !== 'CEO') {
                  await updateDoc(doc(db, 'users', firebaseUser.uid), { role: 'CEO' as Role }).catch(() => {});
                } else if (!isCEOEmail && isX66626 && (currentProfile.role !== 'EMPLOYEE' || !currentProfile.employeeId?.includes('x66626') || currentProfile.position !== '사원')) {
                  await updateDoc(doc(db, 'users', firebaseUser.uid), { 
                    role: 'EMPLOYEE' as Role,
                    permissions: [],
                    position: '사원',
                    employeeId: 'x66626',
                    displayName: currentProfile.displayName?.includes('x66626') ? currentProfile.displayName : '임직원(x66626)'
                  }).catch(() => {});
                }
              } else {
                // If the user profile does NOT exist in Firestore:
                // Only allow the master CEO email to auto-bootstrap!
                const isBootstrapCEO = email.toLowerCase() === 'tjrwnfjqm1@gmail.com';
                
                if (isBootstrapCEO) {
                  const newProfile: UserProfile = {
                    uid: firebaseUser.uid,
                    employeeId: employeeId || 'CEO',
                    email: firebaseUser.email || 'tjrwnfjqm1@gmail.com',
                    displayName: firebaseUser.displayName || '대표이사',
                    role: 'CEO',
                    position: '대표',
                    isActive: true,
                    status: 'ACTIVE',
                    joinedAt: new Date().toISOString(),
                    kudosCount: 0,
                    annualLeaveBalance: 15,
                  };
                  await setDoc(doc(db, 'users', firebaseUser.uid), newProfile).catch(() => {});
                  setProfile(newProfile);
                } else {
                  // Unregistered user! Prevent auto-creation, sign out and throw error
                  console.warn("Unregistered user attempted access without admin registration:", firebaseUser.uid, email);
                  await auth.signOut();
                  setProfile(null);
                  toast.error('등록된 인원이 아닙니다. 관리자에게 사원 등록을 요청하세요.');
                }
              }
            } catch (err) {
              console.error("Profile internal error:", err);
            } finally {
              setLoading(false);
              setIsAuthReady(true);
            }
          }, (error) => {
            clearTimeout(initTimeout);
            console.warn("Profile snapshot error:", error);
            setLoading(false);
            setIsAuthReady(true);
          });
        } else {
          clearTimeout(initTimeout);
          if (unsubscribeProfile) unsubscribeProfile();
          setProfile(null);
          setLoading(false);
          setIsAuthReady(true);
        }
      } catch (err) {
        clearTimeout(initTimeout);
        console.error("Auth process error:", err);
        setLoading(false);
        setIsAuthReady(true);
      }
    });

    return () => {
      clearTimeout(initTimeout);
      unsubscribeAuth();
      if (unsubscribeProfile) unsubscribeProfile();
    };
  }, []);

  return (
    <AuthContext.Provider value={{ user, profile, loading, isAuthReady }}>
      {children}
    </AuthContext.Provider>
  );
};
