import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { Lock, Unlock, AlertTriangle, Check, X, ArrowRight } from 'lucide-react';

export interface ScoreChangeConfirmModalProps {
  isOpen: boolean;
  mode?: 'change' | 'edit' | 'unlock';
  awayTeamName: string;
  homeTeamName: string;
  currentAwayScore: number;
  currentHomeScore: number;
  proposedAwayScore?: number;
  proposedHomeScore?: number;
  reason?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  isSubmitting?: boolean;
  onConfirm: (finalAway: number, finalHome: number) => void | Promise<void>;
  onCancel: () => void;
}

export default function ScoreChangeConfirmModal({
  isOpen,
  mode = 'change',
  awayTeamName,
  homeTeamName,
  currentAwayScore,
  currentHomeScore,
  proposedAwayScore,
  proposedHomeScore,
  reason,
  confirmLabel,
  cancelLabel,
  isSubmitting = false,
  onConfirm,
  onCancel,
}: ScoreChangeConfirmModalProps) {
  const [editAway, setEditAway] = useState<number>(proposedAwayScore ?? currentAwayScore);
  const [editHome, setEditHome] = useState<number>(proposedHomeScore ?? currentHomeScore);

  useEffect(() => {
    if (isOpen) {
      setEditAway(proposedAwayScore ?? currentAwayScore);
      setEditHome(proposedHomeScore ?? currentHomeScore);
    }
  }, [isOpen, currentAwayScore, currentHomeScore, proposedAwayScore, proposedHomeScore]);

  if (!isOpen) return null;

  const isUnlockMode = mode === 'unlock';
  const isEditMode = mode === 'edit';
  const targetAway = isEditMode ? editAway : (proposedAwayScore ?? currentAwayScore);
  const targetHome = isEditMode ? editHome : (proposedHomeScore ?? currentHomeScore);

  return (
    <div
      className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-[120] flex items-center justify-center p-4"
      onClick={onCancel}
    >
      <motion.div
        initial={{ scale: 0.94, opacity: 0, y: 10 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        exit={{ scale: 0.94, opacity: 0, y: 10 }}
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-7 max-w-md w-full shadow-2xl space-y-5 text-slate-900 dark:text-white"
      >
        <div className="flex items-start gap-3.5">
          <div
            className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
              isUnlockMode
                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                : 'bg-indigo-600/10 text-indigo-600 dark:text-indigo-400'
            }`}
          >
            {isUnlockMode ? <Unlock className="w-6 h-6" /> : <Lock className="w-6 h-6" />}
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-lg font-black uppercase tracking-tight leading-tight">
              {isUnlockMode
                ? '¿Desbloquear el score?'
                : '¿Estás seguro de cambiar el score?'}
            </h3>
            <p className="text-xs font-bold text-slate-500 dark:text-slate-400 mt-1 truncate">
              {awayTeamName} vs {homeTeamName}
            </p>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onCancel}
            className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-white rounded-xl transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-300 font-medium">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500 mt-0.5" />
          <span>
            {reason ||
              (isUnlockMode
                ? 'Este marcador está bloqueado (Lock) para evitar que se mueva accidentalmente. Si lo desbloqueas podrás modificarlo libremente.'
                : 'Este marcador está bloqueado (Lock) para evitar cambios accidentales. Confirma si deseas actualizarlo.')}
          </span>
        </div>

        {isEditMode ? (
          <div className="space-y-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/70 rounded-2xl p-4">
            <div className="text-[10px] font-black uppercase tracking-widest text-slate-400 flex items-center justify-between">
              <span>Nuevo Marcador Oficial</span>
              <span>Actual: {currentAwayScore} - {currentHomeScore}</span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block truncate">
                  {awayTeamName} (Visitante)
                </label>
                <input
                  type="number"
                  min={0}
                  value={editAway}
                  onChange={(e) => setEditAway(Math.max(0, parseInt(e.target.value, 10) || 0))}
                  className="w-full bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-center text-lg font-black focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block truncate">
                  {homeTeamName} (Local)
                </label>
                <input
                  type="number"
                  min={0}
                  value={editHome}
                  onChange={(e) => setEditHome(Math.max(0, parseInt(e.target.value, 10) || 0))}
                  className="w-full bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-center text-lg font-black focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>
          </div>
        ) : !isUnlockMode ? (
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/70">
            <div className="text-center space-y-1">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                Score Actual 🔒
              </span>
              <div className="text-2xl font-black text-slate-700 dark:text-slate-200">
                {currentAwayScore} - {currentHomeScore}
              </div>
            </div>
            <ArrowRight className="w-5 h-5 text-indigo-500" />
            <div className="text-center space-y-1">
              <span className="text-[10px] font-black uppercase tracking-wider text-indigo-500 block">
                Nuevo Score
              </span>
              <div className="text-2xl font-black text-indigo-600 dark:text-indigo-400">
                {targetAway} - {targetHome}
              </div>
            </div>
          </div>
        ) : (
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/70 text-center">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
              Marcador Bloqueado Actual
            </span>
            <span className="text-xl font-black text-slate-800 dark:text-white">
              {awayTeamName} {currentAwayScore} - {currentHomeScore} {homeTeamName}
            </span>
          </div>
        )}

        <div className="flex gap-3 pt-1">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onCancel}
            className="flex-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold py-3 px-4 rounded-xl transition-all text-xs uppercase tracking-wider cursor-pointer"
          >
            {cancelLabel || 'Cancelar (Mantener Lock)'}
          </button>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => onConfirm(targetAway, targetHome)}
            className={`flex-1 text-white font-black py-3 px-4 rounded-xl transition-all text-xs uppercase tracking-wider shadow-lg flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
              isUnlockMode
                ? 'bg-amber-600 hover:bg-amber-700 shadow-amber-600/20'
                : 'bg-indigo-600 hover:bg-indigo-700 shadow-indigo-600/25'
            }`}
          >
            <Check className="w-4 h-4" />
            <span>
              {confirmLabel ||
                (isUnlockMode ? 'Sí, Desbloquear' : 'Sí, Cambiar Score')}
            </span>
          </button>
        </div>
      </motion.div>
    </div>
  );
}
