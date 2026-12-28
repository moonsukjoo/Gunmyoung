import React, { useEffect, useState } from 'react';
import {
  EFFICIENCY_TRADE_META,
  EFFICIENCY_TRADE_ORDER,
  EfficiencyConfig,
  EfficiencyTeamColumn,
  EfficiencyTradeKey,
} from '../types';
import {
  DEFAULT_EFFICIENCY_CONFIG,
  saveEfficiencyConfig,
} from '../services/blockEfficiencyService';
import { Plus, Trash2, Save, RotateCcw, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

interface BlockEfficiencySettingsPanelProps {
  config: EfficiencyConfig;
  isLight: boolean;
  currentUser: { uid: string; name?: string };
  onSaved: (nextConfig: EfficiencyConfig) => void;
}

export const BlockEfficiencySettingsPanel: React.FC<BlockEfficiencySettingsPanelProps> = ({
  config,
  isLight,
  currentUser,
  onSaved,
}) => {
  const [draft, setDraft] = useState<EfficiencyConfig>(config);
  const [newTeamTrade, setNewTeamTrade] = useState<EfficiencyTradeKey>('chibu');
  const [newTeamLabel, setNewTeamLabel] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const handleWeightChange = (trade: EfficiencyTradeKey, val: string) => {
    const num = Math.max(0, Math.min(100, Number(val) || 0));
    setDraft((prev) => ({
      ...prev,
      conversionWeights: {
        ...prev.conversionWeights,
        [trade]: num,
      },
    }));
  };

  const handleTeamLabelChange = (id: string, label: string) => {
    setDraft((prev) => ({
      ...prev,
      teams: prev.teams.map((t) => (t.id === id ? { ...t, label } : t)),
    }));
  };

  const handleTeamKeywordsChange = (id: string, raw: string) => {
    const keywords = raw
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    setDraft((prev) => ({
      ...prev,
      teams: prev.teams.map((t) => (t.id === id ? { ...t, keywords } : t)),
    }));
  };

  const handleRemoveTeam = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      teams: prev.teams.filter((t) => t.id !== id),
    }));
  };

  const handleAddTeam = () => {
    const lbl = newTeamLabel.trim();
    if (!lbl) {
      toast.error('추가할 팀/반장 열 이름을 입력해주세요.');
      return;
    }
    const col: EfficiencyTeamColumn = {
      id: `${newTeamTrade}_${Date.now()}`,
      trade: newTeamTrade,
      label: lbl,
      groupType: lbl.startsWith('본)') ? 'DIRECT' : lbl.startsWith('물)') ? 'OUTSOURCE' : 'SUB_PROCESS',
      keywords: [lbl.replace(/^(본|물)\)\s*/, '')],
    };
    setDraft((prev) => ({
      ...prev,
      teams: [...prev.teams, col],
    }));
    setNewTeamLabel('');
    toast.success(`"${lbl}" 컬럼이 추가되었습니다. 하단 [설정 저장]을 눌러 반영하세요.`);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await saveEfficiencyConfig(draft, currentUser);
      onSaved(saved);
      toast.success('팀 컬럼 및 환산능률 가중치 설정이 저장되었습니다.');
    } catch (err) {
      console.error(err);
      toast.error('설정 저장 중 오류가 발생했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const totalWeight = EFFICIENCY_TRADE_ORDER.reduce(
    (s, t) => s + Number(draft.conversionWeights[t] || 0),
    0
  );

  const cardCls = isLight ? 'bg-white border-slate-200' : 'bg-zinc-900/70 border-zinc-800';
  const inputCls = isLight
    ? 'bg-white border-slate-300 text-slate-900'
    : 'bg-zinc-950 border-zinc-700 text-white';

  return (
    <div className="space-y-4">
      {/* 환산능률 가중치 설정 */}
      <div className={`rounded-2xl border p-5 space-y-4 ${cardCls}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black">환산능률 파트별 가중치(%) 설정</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              분석표와 엑셀 상단 헤더의 &ldquo;환산능률(파트-OO%)&rdquo; 표시 및 가중 평균 능률 계산에 반영됩니다.
            </p>
          </div>
          <span
            className={`text-xs font-black px-3 py-1 rounded-full ${
              totalWeight === 100
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
            }`}
          >
            가중치 합계: {totalWeight}%
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
          {EFFICIENCY_TRADE_ORDER.map((trade) => (
            <div key={trade} className={`rounded-xl border p-3 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-zinc-950 border-zinc-800'}`}>
              <label className="text-xs font-black block mb-1.5">{EFFICIENCY_TRADE_META[trade].label}</label>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={draft.conversionWeights[trade] ?? 0}
                  onChange={(e) => handleWeightChange(trade, e.target.value)}
                  className={`w-full h-9 rounded-lg border px-2 text-right font-black tabular-nums text-sm ${inputCls}`}
                />
                <span className="text-xs font-bold text-muted-foreground">%</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 파트별 세부 팀/반장 컬럼 설정 */}
      <div className={`rounded-2xl border p-5 space-y-4 ${cardCls}`}>
        <div>
          <h3 className="text-sm font-black">파트별 팀 · 반장 세부 컬럼 관리</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            AI 출면부 사진인식 시 자동 매칭 키워드로도 사용됩니다. 추후 필요 시 자유롭게 추가/수정할 수 있습니다.
          </p>
          <div className={`mt-2.5 rounded-xl border px-3 py-2 text-[11px] font-bold flex flex-wrap gap-x-4 gap-y-1 ${isLight ? 'bg-indigo-50/70 border-indigo-200 text-indigo-900' : 'bg-indigo-950/30 border-indigo-800/60 text-indigo-200'}`}>
            <span>취부본팀 직장: 최락권</span>
            <span>취부물량팀장: 이광일</span>
            <span>용접본팀 직장: 이진국</span>
            <span>용접물량팀장: 이하림</span>
            <span>사상팀: 용접본팀(이진국) 소속</span>
          </div>
        </div>

        {/* 신규 컬럼 추가 */}
        <div className="flex flex-wrap gap-2 items-center">
          <select
            value={newTeamTrade}
            onChange={(e) => setNewTeamTrade(e.target.value as EfficiencyTradeKey)}
            className={`h-9 rounded-xl border px-3 text-xs font-bold ${inputCls}`}
          >
            {EFFICIENCY_TRADE_ORDER.map((t) => (
              <option key={t} value={t}>{EFFICIENCY_TRADE_META[t].label}</option>
            ))}
          </select>
          <input
            type="text"
            value={newTeamLabel}
            onChange={(e) => setNewTeamLabel(e.target.value)}
            placeholder="예: 본) 홍길동 또는 물) 김철수"
            className={`flex-1 min-w-[200px] h-9 rounded-xl border px-3 text-xs font-medium ${inputCls}`}
          />
          <Button type="button" onClick={handleAddTeam} size="sm" className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold gap-1 cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> 컬럼 추가
          </Button>
        </div>

        <div className="space-y-4">
          {EFFICIENCY_TRADE_ORDER.map((trade) => {
            const list = draft.teams.filter((t) => t.trade === trade);
            return (
              <div key={trade} className={`rounded-xl border p-3.5 space-y-2 ${isLight ? 'bg-slate-50/70 border-slate-200' : 'bg-zinc-950/70 border-zinc-800'}`}>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black">{EFFICIENCY_TRADE_META[trade].label}</span>
                  <span className="text-[11px] font-bold text-muted-foreground">
                    {list.length === 0 ? '단일 실투입 열' : `${list.length}개 세부열`}
                  </span>
                </div>
                {list.map((team) => (
                  <div key={team.id} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      value={team.label}
                      onChange={(e) => handleTeamLabelChange(team.id, e.target.value)}
                      className={`sm:col-span-4 h-8 rounded-lg border px-2 text-xs font-bold ${inputCls}`}
                      placeholder="컬럼명"
                    />
                    <input
                      type="text"
                      value={(team.keywords || []).join(', ')}
                      onChange={(e) => handleTeamKeywordsChange(team.id, e.target.value)}
                      className={`sm:col-span-7 h-8 rounded-lg border px-2 text-xs ${inputCls}`}
                      placeholder="AI 인식 키워드 (쉼표 구분, 예: 최락권, 취부본팀, 본)최락권)"
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveTeam(team.id)}
                      className="sm:col-span-1 h-8 rounded-lg inline-flex items-center justify-center text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                      title="컬럼 삭제"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap justify-between gap-2 pt-2 border-t border-border/60">
          <Button
            type="button"
            variant="outline"
            onClick={() => setDraft(DEFAULT_EFFICIENCY_CONFIG)}
            className="gap-1.5 font-bold cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" /> 기본값 복원
          </Button>
          <Button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-black gap-1.5 cursor-pointer"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            팀 · 환산능률 설정 저장
          </Button>
        </div>
      </div>
    </div>
  );
};
