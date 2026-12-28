import express from "express";
import path from "path";
import nodemailer from "nodemailer";
import admin from "firebase-admin";
import { getFirestore } from "firebase-admin/firestore";
import fs from "fs";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

const app = express();
const PORT = 3000;

let firestoreDb: any;

// Initialize Firebase Admin SDK
try {
  const configPath = path.join(process.cwd(), "firebase-applet-config.json");
  if (fs.existsSync(configPath)) {
    const firebaseConfig = JSON.parse(fs.readFileSync(configPath, "utf8"));
    admin.initializeApp({
      projectId: firebaseConfig.projectId
    });
    console.log("Firebase Admin initialized for project:", firebaseConfig.projectId);
    
    const dbId = firebaseConfig.firestoreDatabaseId || "(default)";
    firestoreDb = getFirestore(undefined, dbId);
  } else {
    admin.initializeApp();
    console.log("Firebase Admin initialized using default credentials");
    firestoreDb = getFirestore();
  }
} catch (error) {
  console.error("Firebase Admin initialization error:", error);
}

// Enable full CORS for Android Native APK (https://localhost) and Web clients
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization");
  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  next();
});

// Set maximum request body sizes to accept large PDF or Excel Base64 payloads
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

// Admin Auth User Reset API Endpoint
app.post("/api/auth/reset-user", async (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).json({ success: false, error: "이메일이 누락되었습니다." });
  }

  try {
    const userRecord = await admin.auth().getUserByEmail(email.toLowerCase().trim());
    await admin.auth().deleteUser(userRecord.uid);
    console.log(`Successfully deleted Firebase Auth user with email: ${email} (UID: ${userRecord.uid})`);
    return res.json({ success: true, message: "Firebase Auth 계정이 삭제되었습니다. 로그인 시 자동 재생성됩니다." });
  } catch (error: any) {
    if (error.code === "auth/user-not-found" || error.code === "user-not-found") {
      console.log(`Auth user for email ${email} not found. No action needed.`);
      return res.json({ success: true, message: "이미 Auth 계정이 존재하지 않습니다." });
    }
    console.error("Failed to delete Auth user:", error);
    return res.status(500).json({ success: false, error: error.message || "Auth 계정 삭제 실패" });
  }
});

// In-memory store for safe temporary report downloads (auto-expires in 15 minutes)
const reportDownloadCache = new Map<string, { filename: string; buffer: Buffer; mimeType: string; expiresAt: number }>();

// Periodic cleanup of expired cache
setInterval(() => {
  const now = Date.now();
  for (const [key, item] of reportDownloadCache.entries()) {
    if (item.expiresAt < now) {
      reportDownloadCache.delete(key);
    }
  }
}, 5 * 60 * 1000);

// Endpoint to prepare download token
app.post("/api/reports/prepare-download", (req, res) => {
  const { filename, base64Data, mimeType } = req.body;
  if (!filename || !base64Data) {
    return res.status(400).json({ success: false, error: "파일명 또는 데이터가 누락되었습니다." });
  }

  let cleanBase64 = base64Data;
  if (base64Data.includes(";base64,")) {
    cleanBase64 = base64Data.split(";base64,")[1];
  }

  const token = "rep_" + Math.random().toString(36).substring(2, 9) + "_" + Date.now();
  const buffer = Buffer.from(cleanBase64, "base64");

  reportDownloadCache.set(token, {
    filename,
    buffer,
    mimeType: mimeType || (filename.endsWith(".pdf") ? "application/pdf" : "application/octet-stream"),
    expiresAt: Date.now() + 15 * 60 * 1000 // 15 mins
  });

  return res.json({
    success: true,
    token,
    downloadUrl: `/api/reports/download/${token}/${encodeURIComponent(filename)}`
  });
});

// Endpoint to stream download with proper Content-Disposition
app.get("/api/reports/download/:token/:filename", (req, res) => {
  const { token } = req.params;
  const item = reportDownloadCache.get(token);
  if (!item) {
    return res.status(404).send("다운로드 세션이 만료되었습니다. 앱에서 다시 다운로드 버튼을 눌러주세요.");
  }

  res.setHeader("Content-Type", item.mimeType);
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(item.filename)}`);
  res.setHeader("Content-Length", item.buffer.length);
  return res.send(item.buffer);
});

// Real Email sending API Endpoint
app.post("/api/send-email", async (req, res) => {
  const { to, subject, filename, base64Data } = req.body;

  if (!to || !filename || !base64Data) {
    return res.status(400).json({
      success: false,
      error: "전송에 필요한 필수 매개변수(to, filename, base64Data)가 누락되었습니다."
    });
  }

  const smtpHost = process.env.SMTP_HOST || "smtp.gmail.com";
  const smtpPort = parseInt(process.env.SMTP_PORT || "465", 10);
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  const smtpSecure = process.env.SMTP_SECURE === "false" ? false : true;
  const smtpFrom = process.env.SMTP_FROM || `건명기업 스마트 안전 관리 <${smtpUser || "noreply@gmail.com"}>`;

  if (!smtpUser || !smtpPass) {
    console.error("SMTP Credentials are not configured in environment variables.");
    return res.status(400).json({
      success: false,
      error: "SMTP 연동 설정이 완료되지 않았습니다.",
      details: "AI Studio의 'Settings -> Secrets' 메뉴에서 SMTP_USER와 SMTP_PASS(Google 앱 비밀번호 등)를 추가하신 후 디바이스에서 다시 발송해 주세요."
    });
  }

  try {
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpSecure,
      auth: {
        user: smtpUser,
        pass: smtpPass
      }
    });

    let cleanBase64 = base64Data;
    if (base64Data.includes(";base64,")) {
      cleanBase64 = base64Data.split(";base64,")[1];
    }

    const fileBuffer = Buffer.from(cleanBase64, "base64");

    const mailOptions = {
      from: smtpFrom,
      to: to,
      subject: subject || `[건명기업] 스마트 안전 관리 시스템 - ${filename}`,
      text: `안녕하세요. 건명기업 스마트 안전 관리 시스템입니다.\n\n요청하신 보고서 파일 [ ${filename} ]을 첨부하여 발송해 드립니다.\n\n감사합니다.\n- 건명기업 안전팀 드림.`,
      attachments: [
        {
          filename: filename,
          content: fileBuffer
        }
      ]
    };

    const info = await transporter.sendMail(mailOptions);
    console.log("Email sent successfully: ", info.messageId);

    return res.json({
      success: true,
      messageId: info.messageId,
      message: "이메일 전송이 성공하였습니다."
    });
  } catch (error: any) {
    console.error("Failed to send email via SMTP:", error);
    return res.status(500).json({
      success: false,
      error: "메일 전송 실패",
      details: error.message || "서버 혹은 SMTP 설정에 문제가 발생했습니다."
    });
  }
});

// Block Efficiency Work Instruction Sheet OCR (Server-side Gemini Vision API)
app.post("/api/block-efficiency/ocr", async (req, res) => {
  try {
    const { imageBase64, mimeType, teamGuide, defaultDate } = req.body || {};

    if (!imageBase64 || typeof imageBase64 !== "string") {
      return res.status(400).json({
        success: false,
        error: "분석할 사진 데이터가 누락되었습니다.",
      });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({
        success: false,
        error: "서버에 GEMINI_API_KEY 환경변수가 설정되지 않았습니다.",
      });
    }

    const cleanBase64 = imageBase64.includes(";base64,")
      ? imageBase64.split(";base64,")[1]
      : imageBase64;

    const allowedMimes = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
    const safeMimeType = allowedMimes.includes(String(mimeType || "").toLowerCase())
      ? String(mimeType).toLowerCase()
      : "image/jpeg";

    const safeDefaultDate =
      typeof defaultDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(defaultDate)
        ? defaultDate
        : new Date().toISOString().slice(0, 10);

    const safeTeamGuide = typeof teamGuide === "string" ? teamGuide.slice(0, 4000) : "";

    const prompt = `당신은 한국 조선소(㈜건명기업 중형선조립)의 종이 출면부 양식인 「작업지시 및 일일안전 점검일지」 손글씨 사진을 초정밀 판독하는 전문 OCR 분석가입니다.

[일일 4장 세트 문서 구조 - 매우 중요!]
하루 출면부는 아래 **4장**(취부 2장 + 용접·물량·사상 2장)으로 구성됩니다:
1. **취부본팀 1장** (예: 「㈜건명기업 취부1」)
   - 관리감독자: 직장 최락권 → 기본 trade="chibu", teamLabel="본) 최락권", sheetRole="CHIBU_MAIN"
   - 같은 장에 의장작업(trade="uijang"), 러그제거/피스제거/지그작업/마킹(trade="chibu"), A/S(recordCategory="AS"), 크레인 운전/신호(recordCategory="EXCLUDED")가 섞여 있을 수 있습니다.
2. **취부물량팀 1장** (예: 「㈜건명기업 취부3」 또는 취부2)
   - **핵심 주의!!** 우상단 관리감독자(작업지휘자) 칸에 **"직장 최락권(인)"**이 인쇄되어 있더라도, **NO.1 성명이 "이광일"**이거나 좌상단 팀명이 **"취부3"/"취부2"**이면 반드시 **취부물량팀(이광일) 시트**입니다!
   - sheetRole="CHIBU_OUTSOURCE", 기본 trade="chibu", teamLabel="물) 이광일" (작업내용에 취부 단어가 생략되고 "4303 E11(C)"만 적혀 있어도 trade="chibu", teamLabel="물) 이광일"!)
   - 같은 장에 "피스제거정리"(chibu), "정도수정"(recordCategory="EXCLUDED" + 확인 note) 등이 포함됩니다.
3. **용접본팀 + 곡직 + 사상 혼합 1장** (예: 「㈜건명기업 용접1」)
   - 관리감독자: 직장 이진국 → 기본 sheetRole="WELD_MAIN_MIXED"
   - **한 장 안에 용접본팀 + 곡직/히팅 + 사상 + 청소 + A/S가 모두 섞여 있습니다! 절대 전체를 한 직종으로 몰지 말고 반드시 행별로 분리하세요:**
     · 일반 용접(W/D, WD, 아이템, Item, 검사준비, A/T, 블럭별 캐리) → trade="yongjeop", teamLabel="본) 이진국"
     · 곡직 / 히팅 / 교정 → trade="chibu", teamLabel="곡직,히팅"
     · 사상 / 그라인 / 청소 → trade="sasang", teamLabel="본) 이진국(사상)"
     · A/S → recordCategory="AS", trade="yongjeop", teamLabel="본) 이진국"
4. **용접물량팀 1장** (예: 「㈜건명기업 용접3」)
   - **핵심 주의!!** 우상단 관리감독자(작업지휘자) 칸에 **"직장 이진국(인)"**이 인쇄되어 있더라도, **NO.1 성명이 "이하림"**이거나 좌상단 팀명이 **"용접3"**이면 반드시 **용접물량팀(이하림) 시트**입니다!
   - sheetRole="WELD_OUTSOURCE", 기본 trade="yongjeop", teamLabel="물) 이하림" (이 시트의 A/S, 검사준비, A/T, 아이템 행도 teamLabel="물) 이하림" 유지!)

[문서 공통 열]
- 좌상단: 팀명 (예: ㈜건명기업 취부1, 취부3, 용접1, 용접3 등)
- 우상단: 안전보건관리책임자 (예: 소장 정재광), 관리감독자(작업지휘자) (예: 직장 최락권 / 직장 이진국), 날짜 (예: 2026년 12월 28일 월요일 -> 2026-12-28)
- 표 「1. 작업지시서」 열: NO | 성명 | 작업지시내용 | 변경작업내용 | 시작시간 | 종료시간 | 특이사항 | 잔업신청 | 건강상태 | 작업전(서명) | 작업후(서명)
- 하단: TBM 활동 내역(주요 내용)

[분류 가능한 파트 및 팀 목록]
${safeTeamGuide}

[필수 판독 및 분류 규칙 - 반드시 정확히 따르세요!]
1. 모든 번호 행(1~18 등)을 빠짐없이 읽으세요. 워터마크(HD HYUNDAI)가 겹쳐도 그 아래 손글씨(성명, 호선, 블럭, 시간, 휴무)를 주의 깊게 판독하세요.
2. 날짜(detectedDate): 우상단 손글씨 날짜를 YYYY-MM-DD로 반환하세요. 안 보이면 "${safeDefaultDate}"를 사용하세요.
3. 취소선(줄 그은 글씨) 무시 규칙 (필수!):
   - 한 칸(또는 작업지시내용~변경작업내용에 걸친 영역)에서 앞부분에 가로줄(취소선)이 그어져 있고 옆에 새 호선·블럭이 적혀 있으면 취소선 글씨는 originalInstruction에 참고로만 남기거나 제외하고, **취소선이 없는 최종 호선·블럭**을 changedInstruction과 shipNo/blockNo에 적용하세요!
   - 예: "~~4297 N22(P) 정도수정~~ 4305 E11(C) 정도수정" → shipNo="4305", blockNo="E11C", changedInstruction="4305 E11C 정도수정"!
4. 빨간색 꼬리 숫자(근무시수 표시) 제거 규칙 (필수!):
   - 작업지시내용/변경작업내용 끝에 빨간 볼펜으로 작게 적은 숫자 "8", "9", "10" 등은 **당일 근무시수 메모**입니다! 블럭 번호나 작업명 일부로 붙이지 말고 반드시 제외하세요!
   - 예: "4303 E11(C) 9" → shipNo="4303", blockNo="E11C", originalInstruction="4303 E11C" (끝의 9 제외!)
   - 예: "8422 S73(P) 피스제거정리 9" → shipNo="8422", blockNo="S73P", originalInstruction="8422 S73P 피스제거정리" (끝의 9 제외!)
5. 동표(" / 〃 / '') 상속 규칙 (필수!):
   - 작업지시내용이나 변경작업내용 칸에 큰따옴표("), 동표(〃), 작은따옴표('')만 적혀 있으면 바로 위 행의 호선·블럭·작업내용을 그대로 복사해 채우세요!
   - 예: 8행이 "8422 S73P W/D"이고 9행이 """이면, 9행도 "8422 S73P W/D"(shipNo="8422", blockNo="S73P")로 반환하세요.
   - 예: 9행이 "8422 S73P 피스제거정리"이고 10행이 """이면, 10행도 "8422 S73P 피스제거정리"(shipNo="8422", blockNo="S73P")로 반환하세요.
   - 변경작업내용 열의 """도 바로 위 행의 변경작업내용을 그대로 상속하세요.
6. 칸 내부 화살표(→) 변경 규칙 (필수!):
   - 변경작업내용 열이 비어 있더라도 작업지시내용 안에 "→"가 있으면 화살표 왼쪽은 originalInstruction, 오른쪽(호선 생략 시 왼쪽 호선 상속)은 changedInstruction으로 분리해 기록하세요!
   - 예: "8422 " → N22(P) Item" → originalInstruction="8422 이전작업", changedInstruction="8422 N22P Item", shipNo="8422", blockNo="N22P"
   - 예: "N22(S) → N22(P) Item" → changedInstruction에 N22P Item 반영
   - 예: "A/S → N22(S)" → recordCategory="AS", blockNo="N22S"
7. 별도 "변경작업내용" 칸 우선 적용: "변경작업내용" 칸에 글씨가 적혀 있으면 변경작업내용의 호선·블럭·작업을 최종 적용하세요! (originalInstruction과 changedInstruction 둘 다 원문 저장)
8. 호선(shipNo)과 블럭(blockNo) 분리:
   - 예: "8422 S73P 취부" → shipNo="8422", blockNo="S73P"
   - 예: "4305 E11'C 러그취부" → shipNo="4305", blockNo="E11C"
   - 예: "4303 E11(C)" → shipNo="4303", blockNo="E11C"
   - 예: "8422 S73(P) 피스제거정리" → shipNo="8422", blockNo="S73P"
   - 예: "4297 N22P 사상" → shipNo="4297", blockNo="N22P"
   - 예: "8422 N24S SS1 SS2 취부" → shipNo="8422", blockNo="N24S"
   - 중요: 블럭 번호(BLK No.)는 보통 [영문 1자 + 숫자 2~3자 + 선택 영문(P/S/A/B/C 등)] 구조입니다. 손글씨의 "S"가 숫자 "5"처럼 보여도 블럭 첫 글자라면 "573P"가 아니라 "S73P"로 정확히 판독하세요!
   - 작은 따옴표(') 및 괄호(예: N22(P), E11(C), S73(P))는 제거하고 영문+숫자는 대문자로 정리하세요(E11(C) → E11C, S73(P) → S73P).
9. 시간 판독: 시작시간(보통 8)과 종료시간(보통 17, 18, 19, 20 등)을 "HH:00" 또는 "HH:mm" 형식으로 반환하세요. **종료시간 칸이 비어 있으면 절대 임의로 추측하지 말고 빈 문자열 ""로 두세요!** (단, 작업내용 끝에 빨간 숫자가 있어도 종료시간 칸이 비었으면 endTime=""로 두고 note에만 참고 표기)
10. 휴무/연차/괄호묶음/미기재 행:
    - "휴 무", "연차", "결근", "병가"로 적힌 행 또는 작업내용·종료시간·서명이 모두 빈 행(세로 화살표/중괄호로 휴무에 묶인 행 포함!)은 모두 recordCategory="ABSENT"로 표시하세요.
11. 크레인 / 정도 / 정도수정 / 대조4팀 마킹 제외 규칙:
    - 작업지시내용이나 적용내용이 "크레인 운전", "크레인", "정도", "정도수정", 또는 대조4팀의 "마킹"이면 recordCategory="EXCLUDED"로 분류하세요! (취부1 시트의 일반 "마킹"은 trade="chibu", recordCategory="NORMAL")
12. 지원작업 별도 분류 규칙: "직영 지원", "개정도", "수중함", 또는 **"판계 중조 ~~ 캐리/캐리지"**만 recordCategory="SUPPORT"로 분류하세요! 일반 블럭의 캐리(예: "8422 S73P 캐리")는 NORMAL 용접(trade="yongjeop")입니다!
13. A/S 작업 별도 분류 규칙: "오작", "A/S", "건명 오작", "직영 오작"은 recordCategory="AS"로 분류하세요! (단, 소속 팀은 시트 팀 유지)
14. 대조4팀 규칙: 대조4팀의 "의장"은 trade="uijang"(NORMAL), "취부"는 trade="chibu"(NORMAL), "마킹"은 EXCLUDED.
15. 실제 조직/팀장 매핑 규칙:
   - 취부본팀 직장: 최락권 (취부1) → trade="chibu", teamLabel="본) 최락권"
   - 취부물량팀장: 이광일 (취부3 / 취부2 / NO.1 이광일) → trade="chibu", teamLabel="물) 이광일"
   - 용접본팀 직장: 이진국 (용접1) → trade="yongjeop", teamLabel="본) 이진국"
   - 용접물량팀장: 이하림 (용접3 / NO.1 이하림) → trade="yongjeop", teamLabel="물) 이하림"
   - 사상/청소(용접본팀 이진국 소속) → trade="sasang", teamLabel="본) 이진국(사상)"
   - 곡직/히팅/정흥식(용접1에 섞여 있어도) → trade="chibu", teamLabel="곡직,히팅"
   - 외국인 작업자(베트남: 웬반따이, 레반동, 판반중키엔, 레안득, 웬공뚜, 마이홍황, 웬딩득, 부이득폐, 웬중화 / 중앙아시아: 라지즈, 오이벡, 알리셰르, 바흐리딘, 에르킨존 등)도 성명을 정확히 옮겨 적으세요.
16. 잔업신청 / 건강상태 / 서명: 체크나 'O' 또는 서명 흔적이 있으면 overtimeRequested, signedBefore, signedAfter를 true로 표시하세요.
17. 확신도(confidence): 손글씨·워터마크·클립 가림·종료시간 미기재·정도수정으로 확인이 필요한 행은 반드시 "LOW"로 표시하세요.
18. JSON으로만 응답하세요.`;

    const ai = new GoogleGenAI({ apiKey });

    // 빠른 응답을 위해 출력 JSON은 핵심 OCR 필드만 간결하게 받고, 세부 분류/직종/팀은 후단 규칙 엔진이 정확히 처리
    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        detectedDate: { type: Type.STRING },
        teamHeader: { type: Type.STRING },
        sheetRole: { type: Type.STRING },
        supervisorName: { type: Type.STRING },
        safetyManagerName: { type: Type.STRING },
        tbmContent: { type: Type.STRING },
        entries: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              workerName: { type: Type.STRING },
              originalInstruction: { type: Type.STRING },
              changedInstruction: { type: Type.STRING },
              shipNo: { type: Type.STRING },
              blockNo: { type: Type.STRING },
              trade: { type: Type.STRING },
              teamLabel: { type: Type.STRING },
              recordCategory: { type: Type.STRING },
              startTime: { type: Type.STRING },
              endTime: { type: Type.STRING },
              confidence: { type: Type.STRING },
            },
            required: ["workerName"],
          },
        },
      },
      required: ["entries"],
    };

    const withTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${label} 시간 초과 (${Math.round(ms / 1000)}초)`)), ms);
        promise
          .then((val) => {
            clearTimeout(timer);
            resolve(val);
          })
          .catch((err) => {
            clearTimeout(timer);
            reject(err);
          });
      });

    const invoke = async (model: string, fastConfig: Record<string, any>) =>
      ai.models.generateContent({
        model,
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType: safeMimeType, data: cleanBase64 } },
              { text: prompt },
            ],
          },
        ],
        config: {
          responseMimeType: "application/json",
          responseSchema,
          temperature: 0.1,
          maxOutputTokens: 4096,
          ...fastConfig,
        },
      });

    const startedAt = Date.now();
    let usedModel = "gemini-3-flash-preview";
    let response;
    try {
      // ThinkingLevel.MINIMAL + 경량 스키마로 고속 정밀 판독 (보통 7~18초/장)
      response = await withTimeout(
        invoke("gemini-3-flash-preview", {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        }),
        45000,
        "AI OCR 1차"
      );
    } catch (firstErr: any) {
      console.warn("Server OCR primary attempt failed/slow, switching to gemini-3.5-flash-lite:", firstErr?.message || firstErr);
      usedModel = "gemini-3.5-flash-lite";
      response = await withTimeout(
        invoke("gemini-3.5-flash-lite", {}),
        30000,
        "AI OCR 백업"
      );
    }

    const elapsedMs = Date.now() - startedAt;
    console.log(`[OCR] model=${usedModel} elapsed=${elapsedMs}ms bytes=${Math.round(cleanBase64.length * 0.75)}`);

    const parsed = JSON.parse(response.text || "{}");
    return res.json({ success: true, data: parsed, meta: { model: usedModel, elapsedMs } });
  } catch (error: any) {
    console.error("Block efficiency OCR endpoint error:", error);
    const msg = error?.message || "서버에서 사진 AI 분석 중 오류가 발생했습니다.";
    return res.status(500).json({
      success: false,
      error: msg.includes("API_KEY_INVALID") || msg.includes("API key not valid")
        ? "서버 AI API 키가 유효하지 않습니다. AI Studio Secrets 설정을 확인해주세요."
        : msg.includes("UNAVAILABLE") || msg.includes("high demand")
        ? "AI 서버가 일시적으로 혼잡합니다. 잠시 후 다시 시도해주세요."
        : msg,
    });
  }
});

// Serve health status
app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

// Configure Vite or Static server
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    // Vite middleware for development
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    // Serve static files in production
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
