import React from 'react';
import { Payslip } from '../types';

interface PayslipDocumentProps {
  payslip: Payslip;
  forceDesktopLayout?: boolean;
}

const PayslipDocument: React.FC<PayslipDocumentProps> = ({ payslip, forceDesktopLayout = false }) => {
  const formatNumber = (num?: number) => (num || 0).toLocaleString();
  const formatDashNumber = (num?: number) => {
    const val = Number(num) || 0;
    return val === 0 ? '-' : val.toLocaleString();
  };
  const formatAnnualDays = (num?: number) => {
    const val = Number(num) || 0;
    if (val >= 1000) return val.toLocaleString();
    return Number.isInteger(val) ? val.toFixed(1) : String(val);
  };

  const customEarnings = (payslip.customEarnings || []).filter(item => item.label?.trim());
  const customDeductions = (payslip.customDeductions || []).filter(item => item.label?.trim());

  // Left rows (excluding 지급액 bottom bar): 1 (출근일수) + 8 (정취~연장근로) + 3 (시간계/시급/시간급여액) + 5 (경력~기타) + customEarnings.length + 2 (수당급여액/총급여액) = 19 + customEarnings.length
  // Right rows (excluding 지급액 bottom bar): 1 (공제내역) + 8 (소득세~반회비) + customDeductions.length + spacerCount + 2 (연차기준일/공제액계) = 11 + customDeductions.length + spacerCount
  const desktopSpacerCount = Math.max(0, 8 + customEarnings.length - customDeductions.length);

  const rowHeightClass = forceDesktopLayout ? 'h-[32px]' : 'h-7 sm:h-[32px]';
  const cellBorderClass = 'border border-black';
  const labelCellClass = forceDesktopLayout
    ? `bg-gray-100 text-center text-xs font-bold ${cellBorderClass} ${rowHeightClass}`
    : `bg-gray-100 text-center text-[11px] sm:text-xs font-bold px-1.5 sm:px-2 ${cellBorderClass} ${rowHeightClass}`;
  const dataCellClass = forceDesktopLayout
    ? `px-3 text-right font-mono text-sm ${cellBorderClass} ${rowHeightClass}`
    : `px-2 sm:px-3 text-right font-mono text-xs sm:text-sm ${cellBorderClass} ${rowHeightClass}`;

  const [yearStr, monthStr] = (payslip.month || '').split('-');
  const monthNum = parseInt(monthStr || '0', 10) || '';
  const netAllowanceSubtotal = (payslip.totalEarnings || 0) - (payslip.baseSalary || 0);

  return (
    <div
      className={
        forceDesktopLayout
          ? 'w-[850px] bg-white text-black p-10 font-sans shadow-lg mx-auto overflow-hidden border-4 border-double border-gray-300'
          : 'w-full max-w-[850px] bg-white text-black p-3 sm:p-7 md:p-10 font-sans shadow-lg mx-auto overflow-hidden border-2 sm:border-4 border-double border-gray-300'
      }
    >
      {/* Title */}
      <div className={forceDesktopLayout ? 'text-center mb-10' : 'text-center mb-4 sm:mb-8 md:mb-10'}>
        <h1
          className={
            forceDesktopLayout
              ? 'text-4xl font-black tracking-[0.25em] mb-2'
              : 'text-lg sm:text-3xl md:text-4xl font-black tracking-[0.12em] sm:tracking-[0.2em] md:tracking-[0.25em] mb-1 sm:mb-2'
          }
        >
          {yearStr}년 {monthNum}월분 급여 명세서
        </h1>
      </div>

      {/* Corporate Info Section */}
      <table className="w-full border-collapse mb-0">
        <tbody>
          <tr className={forceDesktopLayout ? 'h-12' : 'h-9 sm:h-12'}>
            <td
              className={`${cellBorderClass} bg-gray-50 w-1/2 text-center font-bold ${
                forceDesktopLayout ? 'text-xl tracking-widest' : 'text-xs sm:text-lg md:text-xl tracking-wider sm:tracking-widest'
              }`}
            >
              (주)건명기업
            </td>
            <td
              className={`${cellBorderClass} bg-gray-100 w-1/5 text-center font-bold ${
                forceDesktopLayout ? 'text-sm' : 'text-xs sm:text-sm'
              }`}
            >
              성 명
            </td>
            <td
              className={`${cellBorderClass} w-[30%] text-center font-bold ${
                forceDesktopLayout ? 'text-xl' : 'text-sm sm:text-lg md:text-xl'
              }`}
            >
              {payslip.userName}
            </td>
          </tr>
        </tbody>
      </table>

      {/* Main Table Structure: Stacks vertically on mobile (< md), 2-column on desktop/PDF */}
      <div className={forceDesktopLayout ? 'flex flex-row w-full' : 'flex flex-col md:flex-row w-full'}>
        {/* Left / Top: Earnings */}
        <div className={forceDesktopLayout ? 'w-1/2' : 'w-full md:w-1/2'}>
          <table className="w-full border-collapse border-t-0">
            <tbody>
              {/* Row 1: 출근일수 */}
              <tr>
                <td
                  className={`${cellBorderClass} bg-gray-50 ${
                    forceDesktopLayout ? 'w-10' : 'w-7 sm:w-10'
                  } ${rowHeightClass}`}
                />
                <td className={labelCellClass}>출근일수</td>
                <td className={dataCellClass}>
                  {payslip.workDays || 0} 일
                </td>
              </tr>

              {/* Rows 2..9: 과 세 급 여 액 (8 rows) */}
              <tr>
                <td
                  rowSpan={8}
                  className={`${cellBorderClass} ${
                    forceDesktopLayout ? 'w-10 text-xs' : 'w-7 sm:w-10 text-[10px] sm:text-xs'
                  } text-center font-bold bg-gray-50 py-2 leading-relaxed`}
                >
                  과<br />세<br />급<br />여<br />액
                </td>
                <td className={labelCellClass}>정 취</td>
                <td className={dataCellClass}>{payslip.baseHours || 0} 시간</td>
              </tr>
              <tr>
                <td className={labelCellClass}>주 차</td>
                <td className={dataCellClass}>{payslip.weeklyHolidayHours || 0} 시간</td>
              </tr>
              <tr>
                <td className={labelCellClass}>유 휴</td>
                <td className={dataCellClass}>{payslip.paidLeaveHours || 0} 시간</td>
              </tr>
              <tr>
                <td className={labelCellClass}>교 육</td>
                <td className={dataCellClass}>{payslip.trainingHours || 0} 시간</td>
              </tr>
              <tr>
                <td className={labelCellClass}>기 타</td>
                <td className={dataCellClass}>{payslip.otherHours || 0} 시간</td>
              </tr>
              <tr>
                <td className={labelCellClass}>월 휴</td>
                <td className={dataCellClass}>{payslip.monthlyLeaveHours || 0} 시간</td>
              </tr>
              <tr>
                <td className={`${labelCellClass} text-red-600`}>휴일근로</td>
                <td className={`${dataCellClass} text-red-600 font-bold`}>{payslip.holidayWorkHours || 0} 시간</td>
              </tr>
              <tr>
                <td className={`${labelCellClass} text-red-600`}>연장근로</td>
                <td className={`${dataCellClass} text-red-600 font-bold`}>{payslip.overtimeHours || 0} 시간</td>
              </tr>

              {/* Rows 10..12: 시간계, 시급, 시간급여액 (가) */}
              <tr className="bg-gray-100 font-bold">
                <td colSpan={2} className={labelCellClass}>시 간 계</td>
                <td className={dataCellClass}>{payslip.totalHours || 0} 시간</td>
              </tr>
              <tr>
                <td colSpan={2} className={labelCellClass}>시 급</td>
                <td className={dataCellClass}>{formatNumber(payslip.hourlyRate)} 원</td>
              </tr>
              <tr className="bg-blue-50/30">
                <td colSpan={2} className={`${labelCellClass} !bg-blue-50/50`}>시간급여액 (가)</td>
                <td className={`${dataCellClass} font-bold`}>{formatNumber(payslip.baseSalary)} 원</td>
              </tr>

              {/* Rows 13..17: Allowance + Custom Earnings Breakdown */}
              <tr>
                <td
                  rowSpan={5 + customEarnings.length}
                  className={`${cellBorderClass} ${
                    forceDesktopLayout ? 'w-10 text-xs' : 'w-7 sm:w-10 text-[10px] sm:text-xs'
                  } text-center font-bold bg-gray-50 py-2 leading-relaxed`}
                >
                  수<br /><br />당
                </td>
                <td className={labelCellClass}>경 력</td>
                <td className={dataCellClass}>{formatNumber(payslip.experienceAllowance)} 원</td>
              </tr>
              <tr>
                <td className={labelCellClass}>기타수당</td>
                <td className={dataCellClass}>{formatNumber(payslip.otherAllowance)} 원</td>
              </tr>
              <tr>
                <td className={labelCellClass}>년 차</td>
                <td className={dataCellClass}>{formatAnnualDays(payslip.annualLeaveAllowance)} 일</td>
              </tr>
              <tr>
                <td className={labelCellClass}>중 식</td>
                <td className={dataCellClass}>{formatNumber(payslip.mealAllowance)} 원</td>
              </tr>
              <tr>
                <td className={labelCellClass}>기 타</td>
                <td className={dataCellClass}>{formatNumber(payslip.extraAllowance)} 원</td>
              </tr>

              {customEarnings.map((extra, idx) => (
                <tr key={`custom-earn-${idx}`} className="bg-emerald-50/40">
                  <td className={`${labelCellClass} !bg-emerald-50/60 text-emerald-900`}>{extra.label}</td>
                  <td className={`${dataCellClass} font-bold text-emerald-900`}>{formatNumber(extra.amount)} 원</td>
                </tr>
              ))}

              {/* Row 18: 수당급여액 (나) */}
              <tr className="bg-gray-100 font-bold">
                <td colSpan={2} className={labelCellClass}>수당급여액 (나)</td>
                <td className={dataCellClass}>{formatNumber(netAllowanceSubtotal)} 원</td>
              </tr>

              {/* Row 19: 총급여액 (다) (가+나) */}
              <tr className={`bg-gray-200 font-bold ${forceDesktopLayout ? 'h-[36px]' : 'h-9 sm:h-[36px]'}`}>
                <td
                  colSpan={2}
                  className={`${cellBorderClass} text-center ${
                    forceDesktopLayout ? 'text-xs' : 'text-[11px] sm:text-xs'
                  }`}
                >
                  총급여액 (다) (가+나)
                </td>
                <td
                  className={`${dataCellClass} ${
                    forceDesktopLayout ? 'text-base !h-[36px]' : 'text-xs sm:text-base !h-9 sm:!h-[36px] font-black'
                  }`}
                >
                  {formatNumber(payslip.totalEarnings)} 원
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Right / Bottom: Deductions */}
        <div className={forceDesktopLayout ? 'w-1/2' : 'w-full md:w-1/2 mt-2 md:mt-0'}>
          <table
            className={
              forceDesktopLayout
                ? 'w-full border-collapse border-t-0 border-l-0'
                : 'w-full border-collapse md:border-t-0 md:border-l-0'
            }
          >
            <tbody>
              <tr className={rowHeightClass}>
                <td
                  className={`${cellBorderClass} bg-gray-200 text-center font-bold tracking-[0.25em] ${
                    forceDesktopLayout ? 'text-xs' : 'text-xs sm:text-xs'
                  }`}
                  colSpan={2}
                >
                  공 제 내 역
                </td>
              </tr>
              <tr>
                <td className={`${labelCellClass} w-[42%]`}>소득세</td>
                <td className={dataCellClass}>{formatNumber(payslip.incomeTax)} 원</td>
              </tr>
              <tr>
                <td className={labelCellClass}>지방소득세</td>
                <td className={dataCellClass}>{formatNumber(payslip.localIncomeTax)} 원</td>
              </tr>
              <tr>
                <td className={labelCellClass}>건강보험</td>
                <td className={dataCellClass}>{formatNumber(payslip.healthInsurance)} 원</td>
              </tr>
              <tr>
                <td className={labelCellClass}>국민연금</td>
                <td className={dataCellClass}>{formatNumber(payslip.nationalPension)} 원</td>
              </tr>
              <tr>
                <td className={labelCellClass}>고용보험</td>
                <td className={dataCellClass}>{formatNumber(payslip.employmentInsurance)} 원</td>
              </tr>
              <tr>
                <td className={labelCellClass}>식권대</td>
                <td className={dataCellClass}>{formatDashNumber(payslip.mealDeduction)} 원</td>
              </tr>
              <tr>
                <td className={labelCellClass}>세탁비</td>
                <td className={dataCellClass}>{formatDashNumber(payslip.laundryDeduction)} 원</td>
              </tr>
              <tr>
                <td className={labelCellClass}>반회비</td>
                <td className={dataCellClass}>{formatDashNumber(payslip.banhoebiDeduction)} 원</td>
              </tr>

              {customDeductions.map((extra, idx) => (
                <tr key={`custom-ded-${idx}`} className="bg-rose-50/40">
                  <td className={`${labelCellClass} !bg-rose-50/60 text-rose-900`}>{extra.label}</td>
                  <td className={`${dataCellClass} font-bold text-rose-900`}>{formatNumber(extra.amount)} 원</td>
                </tr>
              ))}

              {/* Desktop / Print Spacer Rows to match left Earnings column height */}
              {[...Array(desktopSpacerCount)].map((_, i) => (
                <tr key={i} className={forceDesktopLayout ? '' : 'hidden md:table-row'}>
                  <td className={`${cellBorderClass} bg-white ${rowHeightClass}`}>&nbsp;</td>
                  <td className={`${cellBorderClass} bg-white ${rowHeightClass}`}>&nbsp;</td>
                </tr>
              ))}

              <tr>
                <td className={`${labelCellClass} bg-gray-50`}>연차기준일</td>
                <td className={`${dataCellClass} text-center font-sans font-bold`}>
                  {payslip.annualLeaveBaseDate || '-'}
                </td>
              </tr>
              <tr className={`bg-gray-200 font-bold ${forceDesktopLayout ? 'h-[36px]' : 'h-9 sm:h-[36px]'}`}>
                <td
                  className={`${cellBorderClass} text-center ${
                    forceDesktopLayout ? 'text-xs' : 'text-[11px] sm:text-xs'
                  }`}
                >
                  공제액계 (라)
                </td>
                <td
                  className={`${dataCellClass} ${
                    forceDesktopLayout ? 'text-base !h-[36px]' : 'text-xs sm:text-base !h-9 sm:!h-[36px] font-black'
                  }`}
                >
                  {formatNumber(payslip.totalDeductions)} 원
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* 지급액 (다-라) (Net Pay) */}
      <div
        className={
          forceDesktopLayout
            ? 'w-full border border-black border-t-0 bg-blue-50 flex items-center justify-between px-8 py-4 h-[60px]'
            : 'w-full border border-black border-t-0 bg-blue-50 flex items-center justify-between px-4 py-3 sm:px-8 sm:py-4 mt-2 md:mt-0'
        }
      >
        <div
          className={
            forceDesktopLayout
              ? 'text-lg font-black tracking-wider text-blue-900'
              : 'text-xs sm:text-base md:text-lg font-black tracking-wide text-blue-900'
          }
        >
          지급액 (다-라)
        </div>
        <div className="flex items-baseline gap-1 sm:gap-2">
          <span
            className={
              forceDesktopLayout
                ? 'text-2xl font-black font-mono text-blue-900'
                : 'text-lg sm:text-2xl font-black font-mono text-blue-900'
            }
          >
            {formatNumber(payslip.netPay)}
          </span>
          <span className={forceDesktopLayout ? 'text-lg font-bold text-blue-900' : 'text-sm sm:text-lg font-bold text-blue-900'}>
            원
          </span>
        </div>
      </div>

      {/* Message */}
      <div className={forceDesktopLayout ? 'mt-8 text-center' : 'mt-4 sm:mt-7 text-center'}>
        <p
          className={
            forceDesktopLayout
              ? 'text-lg font-bold tracking-widest flex items-center justify-center gap-2'
              : 'text-xs sm:text-base md:text-lg font-bold tracking-wide sm:tracking-widest flex items-center justify-center gap-1.5 sm:gap-2'
          }
        >
          <span className={forceDesktopLayout ? 'text-xl' : 'text-sm sm:text-xl'}>♣</span>
          귀하의 노고에 진심으로 감사드립니다.
        </p>
      </div>
    </div>
  );
};

export default PayslipDocument;
