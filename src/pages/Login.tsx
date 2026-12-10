import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { signInWithEmailAndPassword, createUserWithEmailAndPassword } from 'firebase/auth';
import { auth, db } from '@/firebase';
import { collection, query, where, getDocs, updateDoc, doc, limit } from 'firebase/firestore';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { User, RefreshCw, KeyRound, Lock, Smartphone, ShieldAlert, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { PinKeypad } from '@/components/PinKeypad';
import { CompanyLogo } from '@/components/CompanyLogo';
import { cn } from '@/lib/utils';
import { UserProfile } from '../types';
import {
  DeviceIdentity,
  formatShortDeviceId,
  getOrCreateDeviceIdentity,
} from '@/services/deviceService';

const PENDING_DEVICE_BIND_KEY = 'gm_pending_device_bind';

interface PendingDeviceBind {
  employeeId: string;
  deviceId: string;
  deviceName: string;
  platform: 'android' | 'ios' | 'web';
  registeredAt: string;
}

function normalizeBirthDateDigits(value?: string | null): string {
  return (value || '').trim().replace(/[\.\-\s]/g, '');
}

function isBirthDateMatch(dbRaw?: string | null, inputRaw?: string | null): boolean {
  const dbDate = normalizeBirthDateDigits(dbRaw);
  const inDate = normalizeBirthDateDigits(inputRaw);
  if (!dbDate || !inDate) return false;
  return (
    dbDate === inDate ||
    (dbDate.length === 8 && dbDate.slice(2) === inDate) ||
    (inDate.length === 8 && inDate.slice(2) === dbDate)
  );
}

export const Login: React.FC = () => {
  const navigate = useNavigate();
  const [employeeId, setEmployeeId] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isRememberId, setIsRememberId] = useState(false);
  const [deviceIdentity, setDeviceIdentity] = useState<DeviceIdentity | null>(null);

  const [isForgotPasswordOpen, setIsForgotPasswordOpen] = useState(false);
  const [forgotPasswordForm, setForgotPasswordForm] = useState({
    employeeId: '',
    birthDate: ''
  });
  const [isResetLoading, setIsResetLoading] = useState(false);

  // First-time device registration confirmation state
  const [pendingRegistrationUser, setPendingRegistrationUser] = useState<{
    employeeId: string;
    displayName: string;
    requiresBirthDate: boolean;
    dbBirthDate: string;
  } | null>(null);
  const [deviceBirthDateInput, setDeviceBirthDateInput] = useState('');

  // Blocked device mismatch alert modal
  const [deviceBlockedInfo, setDeviceBlockedInfo] = useState<{
    employeeId: string;
    displayName: string;
    registeredDeviceName: string;
    registeredShortId: string;
    currentDeviceName: string;
    currentShortId: string;
  } | null>(null);

  useEffect(() => {
    getOrCreateDeviceIdentity().then(setDeviceIdentity).catch(() => {});
  }, []);

  const handleFindPassword = async () => {
    if (!forgotPasswordForm.employeeId || !forgotPasswordForm.birthDate) {
      toast.error('모든 정보를 입력해주세요.');
      return;
    }

    setIsResetLoading(true);
    try {
      const inputId = forgotPasswordForm.employeeId.trim();
      const rawDate = normalizeBirthDateDigits(forgotPasswordForm.birthDate);

      // Search by ID first (lenient matching)
      const q = query(
        collection(db, 'users'), 
        where('employeeId', 'in', [inputId, inputId.toLowerCase(), inputId.toUpperCase()]),
        limit(1)
      );
      
      const snap = await getDocs(q);
      if (snap.empty) {
        toast.error('일치하는 사원 정보가 없습니다. (사번 확인)');
        return;
      }

      const userDoc = snap.docs[0];
      const userData = userDoc.data() as UserProfile;

      if (!isBirthDateMatch(userData.birthDate, rawDate)) {
        toast.error('생년월일이 일치하지 않습니다.');
        return;
      }
      
      // Clear their Firebase Auth account as well, so next login automatically recreates it with their employee ID
      const resetEmail = `${(userData.employeeId || '').toLowerCase()}@shipyard.com`;
      try {
        await fetch('/api/auth/reset-user', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: resetEmail })
        });
      } catch (e) {
        console.warn("Failed to reset auth user on server:", e);
      }

      await updateDoc(doc(db, 'users', userDoc.id), {
        hasCustomPin: false,
        failedLoginAttempts: 0,
        isLocked: false,
        updatedAt: new Date().toISOString()
      });

      toast.success('비밀번호가 사번으로 초기화되었습니다.');
      setIsForgotPasswordOpen(false);
      setForgotPasswordForm({ employeeId: '', birthDate: '' });
    } catch (error: any) {
      console.error("Password Reset Error:", error);
      toast.error('오류가 발생했습니다: ' + (error.message || '다시 시도해주세요'));
    } finally {
      setIsResetLoading(false);
    }
  };
  
  const [rememberedId, setRememberedId] = useState<string | null>(null);
  const [rememberedName, setRememberedName] = useState<string | null>(null);
  const [isRememberedMode, setIsRememberedMode] = useState(false);

  useEffect(() => {
    const savedId = localStorage.getItem('remembered_employeeId');
    const savedName = localStorage.getItem('remembered_displayName');
    const isRemembered = localStorage.getItem('save_employee_id') === 'true';
    if (isRemembered && savedId) {
      setIsRememberId(true);
      setEmployeeId(savedId);
      if (savedName) {
        setRememberedId(savedId);
        setRememberedName(savedName);
        setIsRememberedMode(true);
      }
    }
  }, []);

  const handleLogin = async (e?: React.FormEvent, skipDeviceRegisterPrompt = false) => {
    if (e) e.preventDefault();
    if (isLoading) return;
    const id = (isRememberedMode ? (rememberedId || '') : employeeId).trim();
    const cleanPassword = password.trim();

    if (!id || !cleanPassword) { 
      toast.error('사번과 비밀번호를 모두 입력해주세요.'); 
      return; 
    }
    setIsLoading(true);
    
    try {
      const currentDevice = deviceIdentity || (await getOrCreateDeviceIdentity());
      const email = id.includes('@') ? id : `${id.toLowerCase()}@shipyard.com`;
      const isMasterAdmin = id.toLowerCase() === 'tjrwnfjqm1@gmail.com' || email.toLowerCase() === 'tjrwnfjqm1@gmail.com';
      let userData: UserProfile | null = null;
      let userDocId: string | null = null;

      // 1. Check if the employee is registered in the system (except master admin email)
      if (!isMasterAdmin) {
        const possibleIds = [id, id.toLowerCase(), id.toUpperCase()];
        const usersRef = collection(db, 'users');
        const qId = query(usersRef, where('employeeId', 'in', possibleIds), limit(1));
        const userSnap = await getDocs(qId);

        let registeredDoc = userSnap.empty ? null : userSnap.docs[0];

        // Also check by email if not found by employeeId
        if (!registeredDoc) {
          const qEmail = query(usersRef, where('email', '==', email.toLowerCase()), limit(1));
          const emailSnap = await getDocs(qEmail);
          if (!emailSnap.empty) {
            registeredDoc = emailSnap.docs[0];
          }
        }

        if (!registeredDoc) {
          toast.error('등록되지 않은 사원입니다. 관리자에게 사원 등록을 요청하세요.');
          setIsLoading(false);
          return;
        }

        userData = registeredDoc.data() as UserProfile;
        userDocId = registeredDoc.id;

        const isRetiredOrInactive = userData.status === 'RETIRED' || !!userData.resignedAt || (userData.isActive === false && userData.status !== 'ACTIVE' && userData.status !== 'ON_LEAVE');
        if (isRetiredOrInactive) {
          toast.error('퇴사 또는 비활성화된 계정입니다. 로그인할 수 없습니다.');
          setIsLoading(false);
          return;
        }

        // 1-B. Device Match & First-Time Registration Check
        const isDeviceExempt = userData.deviceLockExempt === true;
        const registeredDeviceId = (userData.registeredDeviceId || '').trim();

        if (!isDeviceExempt) {
          if (registeredDeviceId && registeredDeviceId !== currentDevice.deviceId) {
            setDeviceBlockedInfo({
              employeeId: userData.employeeId || id,
              displayName: userData.displayName || id,
              registeredDeviceName: userData.registeredDeviceName || '기존 등록 기기',
              registeredShortId: formatShortDeviceId(registeredDeviceId),
              currentDeviceName: currentDevice.deviceName,
              currentShortId: formatShortDeviceId(currentDevice.deviceId),
            });
            setPassword('');
            setIsLoading(false);
            return;
          }

          // First-time device registration: pre-validate initial password format if no custom PIN, then ask user to confirm & verify birthDate
          if (!registeredDeviceId && !skipDeviceRegisterPrompt) {
            const dbEmpIdCheck = userData.employeeId || id;
            if (userData.hasCustomPin !== true && cleanPassword.toLowerCase() !== dbEmpIdCheck.toLowerCase()) {
              toast.error('사번 또는 비밀번호가 올바르지 않습니다.');
              setIsLoading(false);
              return;
            }
            setDeviceBirthDateInput('');
            setPendingRegistrationUser({
              employeeId: dbEmpIdCheck,
              displayName: userData.displayName || dbEmpIdCheck,
              requiresBirthDate: Boolean(normalizeBirthDateDigits(userData.birthDate)),
              dbBirthDate: userData.birthDate || '',
            });
            setIsLoading(false);
            return;
          }
        }
      }

      // 2. Record pending device bind before Auth sign-in so AuthProvider migration uses it cleanly
      const dbEmployeeId = userData ? (userData.employeeId || id) : id;
      const nowIso = new Date().toISOString();
      if (!isMasterAdmin && userData && !userData.deviceLockExempt && !userData.registeredDeviceId) {
        const pendingBind: PendingDeviceBind = {
          employeeId: dbEmployeeId,
          deviceId: currentDevice.deviceId,
          deviceName: currentDevice.deviceName,
          platform: currentDevice.platform,
          registeredAt: nowIso,
        };
        try {
          sessionStorage.setItem(PENDING_DEVICE_BIND_KEY, JSON.stringify(pendingBind));
        } catch {
          // ignore sessionStorage error
        }
      } else {
        try {
          sessionStorage.removeItem(PENDING_DEVICE_BIND_KEY);
        } catch {
          // ignore
        }
      }

      // 3. Perform authentication with credentials
      const hasCustomPin = userData ? userData.hasCustomPin === true : false;
      const targetEmail = isMasterAdmin ? id : `${(dbEmployeeId || '').toLowerCase()}@shipyard.com`;

      let loggedIn = false;

      // Case A: User has a custom PIN (typically 6 digits set in MyPage)
      if (hasCustomPin) {
        try {
          await signInWithEmailAndPassword(auth, targetEmail, cleanPassword);
          loggedIn = true;
        } catch (err: any) {
          try { sessionStorage.removeItem(PENDING_DEVICE_BIND_KEY); } catch {}
          // If login fails, check if they entered their employeeId as password
          const isEnteringIdAsPassword = cleanPassword.toLowerCase() === (dbEmployeeId || '').toLowerCase();
          if (isEnteringIdAsPassword) {
            toast.error('PIN 번호가 설정되어 있습니다. 사번 대신 설정한 PIN 번호(6자리)를 입력해주세요.');
            setIsLoading(false);
            return;
          }
          toast.error('사번 또는 비밀번호가 올바르지 않습니다.');
          setIsLoading(false);
          return;
        }
      } else {
        // Case B: User does not have a custom PIN, password should be their employee ID (case-insensitive)
        const isEnteringIdAsPassword = cleanPassword.toLowerCase() === (dbEmployeeId || '').toLowerCase();

        if (isEnteringIdAsPassword) {
          const getPadded = (p: string) => {
            const low = p.toLowerCase();
            return low.length < 6 ? low.padEnd(6, '0') : low;
          };

          // Attempt sequence of different casing and padding options for existing Auth accounts
          const loginPasswords = [
            cleanPassword,
            getPadded(cleanPassword),
            dbEmployeeId,
            getPadded(dbEmployeeId),
            (dbEmployeeId || '').toLowerCase(),
            (dbEmployeeId || '').toUpperCase()
          ];
          const uniquePasswords = [...new Set(loginPasswords)];

          for (const pwd of uniquePasswords) {
            try {
              await signInWithEmailAndPassword(auth, targetEmail, pwd);
              loggedIn = true;
              break;
            } catch (err) {
              // Try next casing/padding
            }
          }

          // If no existing casing matched, create the Auth account with normalized casing
          if (!loggedIn) {
            // Firebase Auth requires min 6 character password. Pad short employee IDs behind the scenes
            const createPassword = (dbEmployeeId || '').toLowerCase().length < 6 
              ? (dbEmployeeId || '').toLowerCase().padEnd(6, '0') 
              : (dbEmployeeId || '').toLowerCase();

            try {
              await createUserWithEmailAndPassword(auth, targetEmail, createPassword);
              loggedIn = true;
            } catch (createErr: any) {
              if (createErr.code === 'auth/email-already-in-use') {
                // Stale Auth user exists with a different password. Self-heal by resetting on the server and recreating!
                try {
                  console.log("Self-healing: deleting stale Auth account for " + targetEmail);
                  await fetch('/api/auth/reset-user', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email: targetEmail })
                  });
                  // Recreate on-the-fly
                  await createUserWithEmailAndPassword(auth, targetEmail, createPassword);
                  loggedIn = true;
                } catch (selfHealErr: any) {
                  try { sessionStorage.removeItem(PENDING_DEVICE_BIND_KEY); } catch {}
                  console.error("Self-healing failed:", selfHealErr);
                  toast.error('비밀번호가 일치하지 않습니다. PIN 번호가 설정되어 있는지 확인해주세요.');
                  setIsLoading(false);
                  return;
                }
              } else {
                try { sessionStorage.removeItem(PENDING_DEVICE_BIND_KEY); } catch {}
                toast.error('로그인에 실패했습니다. 비밀번호를 확인해주세요.');
                setIsLoading(false);
                return;
              }
            }
          }
        } else {
          // If they typed something else but hasCustomPin is false
          try {
            await signInWithEmailAndPassword(auth, targetEmail, cleanPassword);
            loggedIn = true;
          } catch (err: any) {
            try { sessionStorage.removeItem(PENDING_DEVICE_BIND_KEY); } catch {}
            toast.error('사번 또는 비밀번호가 올바르지 않습니다.');
            setIsLoading(false);
            return;
          }
        }
      }

      // 4. Persist device registration / login device info if direct UID doc exists
      const signedUid = auth.currentUser?.uid;
      if (loggedIn && signedUid) {
        const targetUid = userDocId === signedUid ? signedUid : signedUid;
        const devicePayload: Record<string, any> = {
          lastLoginDeviceId: currentDevice.deviceId,
          lastLoginDeviceName: currentDevice.deviceName,
          lastLoginAt: nowIso,
          updatedAt: nowIso,
        };
        if (!isMasterAdmin && userData && !userData.deviceLockExempt && !userData.registeredDeviceId) {
          devicePayload.registeredDeviceId = currentDevice.deviceId;
          devicePayload.registeredDeviceName = currentDevice.deviceName;
          devicePayload.registeredDevicePlatform = currentDevice.platform;
          devicePayload.deviceRegisteredAt = nowIso;
        }
        await updateDoc(doc(db, 'users', targetUid), devicePayload).catch(() => {
          // If doc is still migrating from manual_..., AuthProvider handles pending_device_bind
        });
      }

      setPendingRegistrationUser(null);

      if (isRememberId) {
        localStorage.setItem('remembered_employeeId', id);
        if (userData?.displayName) {
          localStorage.setItem('remembered_displayName', userData.displayName);
        }
        localStorage.setItem('save_employee_id', 'true');
      } else {
        localStorage.removeItem('remembered_employeeId');
        localStorage.removeItem('remembered_displayName');
        localStorage.setItem('save_employee_id', 'false');
      }
      toast.success(
        userData && !userData.registeredDeviceId && !userData.deviceLockExempt && !isMasterAdmin
          ? `기기 등록 및 로그인 완료 (${currentDevice.deviceName})`
          : '로그인되었습니다.'
      );
      navigate('/');
    } catch (e: any) { 
      try { sessionStorage.removeItem(PENDING_DEVICE_BIND_KEY); } catch {}
      toast.error('로그인 실패: 사번과 비밀번호를 확인해주세요.'); 
    } finally { 
      setIsLoading(false); 
    }
  };

  const handleConfirmDeviceRegistration = async () => {
    if (!pendingRegistrationUser) return;
    if (pendingRegistrationUser.requiresBirthDate) {
      if (!deviceBirthDateInput.trim()) {
        toast.error('본인 확인을 위해 생년월일을 입력해주세요.');
        return;
      }
      if (!isBirthDateMatch(pendingRegistrationUser.dbBirthDate, deviceBirthDateInput)) {
        toast.error('생년월일이 일치하지 않습니다. 인사팀에 등록된 생년월일을 확인해주세요.');
        return;
      }
    }
    await handleLogin(undefined, true);
  };

  const handlePinInput = (digit: string) => {
    if (password.length < 20) setPassword(prev => prev + digit);
  };

  const handlePinDelete = () => setPassword(prev => prev.slice(0, -1));
  const handlePinClear = () => setPassword('');

  // Handle PIN auto-login only for 6 digit PINs if in remembered mode
  useEffect(() => {
    if (isRememberedMode && password.length === 6 && !pendingRegistrationUser && !deviceBlockedInfo) {
      handleLogin();
    }
  }, [password, isRememberedMode]);

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md flex flex-col h-full space-y-8 animate-in fade-in duration-200">
        <div className="flex flex-col items-center gap-6 py-6">
          <div className="w-20 h-20 bg-transparent flex items-center justify-center p-2">
            <CompanyLogo className="w-full h-full" />
          </div>
          <div className="text-center space-y-2">
            <h2 className="text-2xl font-black text-foreground">
              {isRememberedMode ? `${rememberedName}님,` : "반갑습니다,"}
            </h2>
            <p className="text-muted-foreground font-bold text-sm">
              {isRememberedMode ? "비밀번호를 입력해 주세요" : "사번과 비밀번호를 입력해 주세요"}
            </p>
          </div>
          
          <div className="flex gap-3 h-4 items-center">
            {[...Array(6)].map((_, i) => (
              <div key={i} className={cn("w-2.5 h-2.5 rounded-full transition-all duration-300", password.length > i ? "bg-primary scale-125 shadow-[0_0_10px_#3182f6]" : "bg-foreground/20")} />
            ))}
            {password.length > 6 && <span className="text-[10px] font-black text-primary">+{password.length - 6}</span>}
          </div>
        </div>

        <div className="space-y-4 px-2">
          {!isRememberedMode && (
            <div className="relative">
              <User className="absolute left-5 top-1/2 -translate-y-1/2 w-4 h-4 text-foreground/40" />
              <Input 
                placeholder="사원번호 입력" 
                value={employeeId} 
                onChange={e => setEmployeeId(e.target.value)} 
                className="h-16 pl-14 bg-card border-none rounded-2xl text-lg font-black text-foreground placeholder:text-muted-foreground focus:ring-1 focus:ring-primary/50 transition-all"
              />
            </div>
          )}

          <div className="relative">
            <Lock className="absolute left-5 top-1/2 -translate-y-1/2 w-4 h-4 text-foreground/40" />
            <Input 
              type="password"
              placeholder="비밀번호 입력" 
              value={password} 
              onChange={e => setPassword(e.target.value)} 
              className="h-16 pl-14 bg-card border-none rounded-2xl text-lg font-black text-foreground placeholder:text-muted-foreground focus:ring-1 focus:ring-primary/50 transition-all"
            />
          </div>
          
          <div className="flex items-center justify-between px-2">
            <div className="flex items-center gap-2">
              <Checkbox id="rem" checked={isRememberId} onCheckedChange={v => setIsRememberId(!!v)} className="bg-card border-white/10" />
              <label htmlFor="rem" className="text-xs font-black text-muted-foreground">자동 로그인</label>
            </div>
            
            <Dialog open={isForgotPasswordOpen} onOpenChange={setIsForgotPasswordOpen}>
              <DialogTrigger
                render={
                  <button type="button" className="text-xs font-black text-primary hover:underline">비밀번호 찾기</button>
                }
              />
              <DialogContent className="bg-card border-none rounded-[2rem] shadow-2xl max-w-sm w-[90%] p-8 overflow-hidden text-foreground">
                <DialogHeader className="items-center text-center space-y-4">
                  <div className="w-16 h-16 bg-primary/10 rounded-2xl flex items-center justify-center">
                    <KeyRound className="w-8 h-8 text-primary" />
                  </div>
                  <div className="space-y-1">
                    <DialogTitle className="text-xl font-black tracking-tighter">비밀번호 찾기</DialogTitle>
                    <DialogDescription className="text-muted-foreground font-bold text-xs text-center">
                      사번과 생년월일을 입력하시면<br />비밀번호가 사번으로 초기화됩니다.
                    </DialogDescription>
                  </div>
                </DialogHeader>
                
                <div className="space-y-4 py-6">
                  <div className="space-y-2">
                    <Label className="text-[10px] font-black text-muted-foreground uppercase tracking-widest ml-1">사원번호</Label>
                    <Input 
                      placeholder="사번 입력 (예: X22222)"
                      value={forgotPasswordForm.employeeId}
                      onChange={e => setForgotPasswordForm(prev => ({...prev, employeeId: e.target.value}))}
                      className="h-14 bg-muted border-border rounded-xl font-bold"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-[10px] font-black text-muted-foreground uppercase tracking-widest ml-1">생년월일</Label>
                    <Input 
                      type="text"
                      placeholder="예: 1986.03.30 또는 860330"
                      value={forgotPasswordForm.birthDate}
                      onChange={e => setForgotPasswordForm(prev => ({...prev, birthDate: e.target.value}))}
                      className="h-14 bg-muted border-border rounded-xl font-bold"
                    />
                  </div>
                </div>

                <Button 
                  onClick={handleFindPassword}
                  disabled={isResetLoading}
                  className="w-full h-14 bg-primary text-white font-black rounded-xl shadow-lg shadow-primary/20"
                >
                  {isResetLoading ? <RefreshCw className="w-5 h-5 animate-spin" /> : '비밀번호 초기화'}
                </Button>
              </DialogContent>
            </Dialog>
          </div>
        </div>

        <PinKeypad 
          onInput={handlePinInput} 
          onDelete={handlePinDelete} 
          onClear={handlePinClear} 
          passwordLength={password.length}
          onBack={() => setIsRememberedMode(false)}
          onOtherMethod={() => setIsRememberedMode(false)}
          className={cn(!isRememberedMode && "hidden")}
        />

        <div className="flex flex-col gap-4 px-2">
          <Button 
            onClick={() => handleLogin()} 
            disabled={isLoading || password.length < 1} 
            className="h-16 bg-primary text-white font-black text-lg rounded-2xl shadow-lg shadow-primary/20 active:scale-95 transition-all"
          >
            {isLoading ? <RefreshCw className="w-6 h-6 animate-spin" /> : '로그인하기'}
          </Button>

          {isRememberedMode && (
            <button 
              onClick={() => {
                setIsRememberedMode(false);
                setPassword('');
                setEmployeeId('');
              }} 
              className="text-xs font-black text-foreground/40 uppercase tracking-widest text-center w-full hover:text-foreground transition-colors py-4"
            >
              다른 계정으로 로그인
            </button>
          )}
        </div>

        <div className="pt-4 text-center space-y-2">
          {deviceIdentity && (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-card/80 border border-border/60 text-[11px] font-bold text-muted-foreground">
              <Smartphone className="w-3.5 h-3.5 text-primary" />
              <span>현재 기기: {deviceIdentity.deviceName}</span>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-muted text-foreground/80">
                #{formatShortDeviceId(deviceIdentity.deviceId)}
              </span>
            </div>
          )}
          <p className="text-[10px] font-black text-muted-foreground uppercase tracking-widest opacity-60">© 2026 건명기업 HRM</p>
        </div>
      </div>

      {/* First-Time Device Binding Verification Dialog */}
      <Dialog
        open={Boolean(pendingRegistrationUser)}
        onOpenChange={(open) => {
          if (!open) {
            setPendingRegistrationUser(null);
            setDeviceBirthDateInput('');
          }
        }}
      >
        <DialogContent className="bg-card border border-border rounded-[2rem] shadow-2xl max-w-sm w-[92%] p-7 text-foreground">
          <DialogHeader className="items-center text-center space-y-3">
            <div className="w-14 h-14 bg-primary/12 rounded-2xl flex items-center justify-center text-primary">
              <ShieldCheck className="w-7 h-7" />
            </div>
            <DialogTitle className="text-lg font-black tracking-tight">
              전용 로그인 기기 등록
            </DialogTitle>
            <DialogDescription className="text-xs font-bold text-muted-foreground leading-relaxed text-center">
              <strong className="text-foreground">{pendingRegistrationUser?.displayName}</strong>님 계정의 보안을 위해 현재 기기를 전용 로그인 기기로 등록합니다.
              등록 후에는 다른 기기에서 로그인할 수 없습니다.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="p-3.5 rounded-2xl bg-muted/60 border border-border space-y-1 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground font-bold">등록할 기기</span>
                <span className="font-black text-foreground">{deviceIdentity?.deviceName || '현재 기기'}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground font-bold">기기 식별코드</span>
                <span className="font-mono font-black text-primary">
                  #{formatShortDeviceId(deviceIdentity?.deviceId)}
                </span>
              </div>
            </div>

            {pendingRegistrationUser?.requiresBirthDate && (
              <div className="space-y-1.5">
                <Label className="text-[11px] font-black text-muted-foreground ml-1">
                  본인 확인 · 생년월일 6자리 또는 8자리
                </Label>
                <Input
                  type="text"
                  inputMode="numeric"
                  placeholder="예: 860330 또는 19860330"
                  value={deviceBirthDateInput}
                  onChange={(e) => setDeviceBirthDateInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleConfirmDeviceRegistration();
                  }}
                  className="h-12 bg-muted border-border rounded-xl font-bold text-center text-base"
                  autoFocus
                />
              </div>
            )}
          </div>

          <div className="flex gap-2.5">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setPendingRegistrationUser(null);
                setDeviceBirthDateInput('');
              }}
              className="flex-1 h-12 rounded-xl font-black"
            >
              취소
            </Button>
            <Button
              type="button"
              onClick={handleConfirmDeviceRegistration}
              disabled={isLoading}
              className="flex-1 h-12 bg-primary text-primary-foreground rounded-xl font-black shadow-lg shadow-primary/20"
            >
              {isLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : '등록 후 로그인'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Blocked Non-Registered Device Alert Dialog */}
      <Dialog
        open={Boolean(deviceBlockedInfo)}
        onOpenChange={(open) => {
          if (!open) setDeviceBlockedInfo(null);
        }}
      >
        <DialogContent className="bg-card border border-rose-500/30 rounded-[2rem] shadow-2xl max-w-sm w-[92%] p-7 text-foreground">
          <DialogHeader className="items-center text-center space-y-3">
            <div className="w-14 h-14 bg-rose-500/12 rounded-2xl flex items-center justify-center text-rose-500">
              <ShieldAlert className="w-7 h-7" />
            </div>
            <DialogTitle className="text-lg font-black tracking-tight text-rose-600 dark:text-rose-400">
              등록된 기기가 아닙니다
            </DialogTitle>
            <DialogDescription className="text-xs font-bold text-muted-foreground leading-relaxed text-center">
              <strong className="text-foreground">{deviceBlockedInfo?.displayName} ({deviceBlockedInfo?.employeeId})</strong> 계정은 다른 기기에 등록되어 있어 로그인할 수 없습니다.
            </DialogDescription>
          </DialogHeader>

          {deviceBlockedInfo && (
            <div className="space-y-2.5 py-3 text-xs">
              <div className="p-3 rounded-xl bg-muted/60 border border-border flex items-center justify-between">
                <span className="text-muted-foreground font-bold">등록된 기기</span>
                <span className="font-black text-foreground">
                  {deviceBlockedInfo.registeredDeviceName} (#{deviceBlockedInfo.registeredShortId})
                </span>
              </div>
              <div className="p-3 rounded-xl bg-rose-500/5 border border-rose-500/20 flex items-center justify-between">
                <span className="text-rose-600 dark:text-rose-400 font-bold">현재 접속 기기</span>
                <span className="font-black text-rose-600 dark:text-rose-400">
                  {deviceBlockedInfo.currentDeviceName} (#{deviceBlockedInfo.currentShortId})
                </span>
              </div>
              <p className="text-[11px] font-bold text-muted-foreground leading-relaxed px-1 pt-1">
                휴대폰을 교체하셨거나 새 기기에서 로그인해야 하는 경우 관리자에게 <strong>인사관리 &gt; 기기 초기화</strong>를 요청해 주세요.
              </p>
            </div>
          )}

          <Button
            type="button"
            onClick={() => setDeviceBlockedInfo(null)}
            className="w-full h-12 bg-primary text-primary-foreground rounded-xl font-black"
          >
            확인
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
};

