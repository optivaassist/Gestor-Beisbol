import React, { useState, useRef, useEffect } from 'react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { doc, updateDoc } from 'firebase/firestore';
import { Game, Team, Player, UserProfile, GameBoxScoreData, GamePitchingData } from '../types';
import { motion, AnimatePresence } from 'motion/react';
import {
  Upload,
  BookOpen,
  X,
  FileCheck,
  Loader2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  AlertCircle,
  Sparkles,
  CheckCircle2,
  Users,
  Calendar,
  MapPin,
  RefreshCw,
  Lock
} from 'lucide-react';
import {
  processScorebookFile,
  fetchTeamRoster,
  reconcileBoxScore,
  reconcilePitchingBoxScore,
  mergeBoxScores,
  mergePitchingBoxScores,
  cleanFirestoreData,
  saveScorebookFile,
  sanitizeScorebooksForMainDoc,
  hasUploadedBooks,
  resolveUploadedSheetTargets,
  buildSyncedScorebooks,
  isSheetUploaded,
  detectScorebookFileKind,
  extractDroppedScorebookFile,
  isScoreLocked,
  isTeamBoxScoreLocked,
  buildBoxScoreLocksMap
} from '../utils/scorebookUtils';
import { parseApiResponse } from '../utils/apiHelper';
import { Target, Activity } from 'lucide-react';
import ScoreChangeConfirmModal from './ScoreChangeConfirmModal';
import BoxScoreLockConfirmModal from './BoxScoreLockConfirmModal';

interface ScorebookUploadModalProps {
  games: Game[];
  teams: Team[];
  userProfile?: UserProfile | null;
  initialGameId?: string | null;
  initialCategory?: 'batting' | 'pitching';
  initialTeamType?: 'away' | 'home';
  onClose: () => void;
  onSuccess: (game: Game) => void;
}

export default function ScorebookUploadModal({
  games,
  teams,
  userProfile,
  initialGameId,
  initialCategory = 'batting',
  initialTeamType = 'away',
  onClose,
  onSuccess
}: ScorebookUploadModalProps) {
  const [selectedGameId, setSelectedGameId] = useState<string>(initialGameId || (games[0]?.id || ''));
  const [showGamePicker, setShowGamePicker] = useState<boolean>(!initialGameId);
  const [category, setCategory] = useState<'batting' | 'pitching'>(initialCategory);
  const [targetTeam, setTargetTeam] = useState<'away' | 'home'>(initialTeamType);
  const [file, setFile] = useState<File | null>(null);
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null);
  const [fileType, setFileType] = useState<'image' | 'pdf' | 'excel' | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStep, setProcessingStep] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pendingScoreConfirm, setPendingScoreConfirm] = useState<{
    proposedAway: number;
    proposedHome: number;
    updatedGame: Game;
  } | null>(null);
  const [savingScoreConfirm, setSavingScoreConfirm] = useState(false);
  const [pendingLockedOverwrite, setPendingLockedOverwrite] = useState<{
    teamName: string;
    teamType: 'away' | 'home';
    categoryLabel: string;
    lockedBy?: string;
    onConfirmOverwrite: () => Promise<void>;
  } | null>(null);
  const [confirmingLockedOverwrite, setConfirmingLockedOverwrite] = useState(false);

  // Roster counts for preview
  const [homeRoster, setHomeRoster] = useState<Player[]>([]);
  const [awayRoster, setAwayRoster] = useState<Player[]>([]);
  const [loadingRosters, setLoadingRosters] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef<number>(0);

  // Available games: all games so any game can have scorebook uploaded
  const availableGames = games;

  // Auto-select game if initialGameId is given or default to first
  useEffect(() => {
    if (initialGameId && games.some(g => g.id === initialGameId)) {
      setSelectedGameId(initialGameId);
      setShowGamePicker(false);
    } else if (!selectedGameId && availableGames.length > 0) {
      setSelectedGameId(availableGames[0].id);
    }
  }, [availableGames, selectedGameId, initialGameId, games]);

  useEffect(() => {
    if (initialCategory) {
      setCategory(initialCategory);
    }
    if (initialTeamType) {
      setTargetTeam(initialTeamType);
    }
  }, [initialCategory, initialTeamType]);

  const selectedGame = games.find(g => g.id === selectedGameId);

  // Fetch rosters when selected game changes
  useEffect(() => {
    if (!selectedGame) {
      setHomeRoster([]);
      setAwayRoster([]);
      return;
    }

    let isMounted = true;
    setLoadingRosters(true);

    Promise.all([
      fetchTeamRoster(selectedGame.homeTeamId, selectedGame.homeTeamName, teams),
      fetchTeamRoster(selectedGame.awayTeamId, selectedGame.awayTeamName, teams)
    ]).then(([home, away]) => {
      if (isMounted) {
        setHomeRoster(home);
        setAwayRoster(away);
        setLoadingRosters(false);
      }
    }).catch(err => {
      console.warn('Error loading rosters for game:', err);
      if (isMounted) setLoadingRosters(false);
    });

    return () => {
      isMounted = false;
    };
  }, [selectedGame, teams]);

  const handleSelectFile = (selectedFile: File) => {
    const detected = detectScorebookFileKind(selectedFile);
    if (detected === 'unsupported') {
      setErrorMessage('Formato de archivo no compatible. Arrastra o selecciona una imagen (JPG, PNG, WEBP), PDF o Excel.');
      return;
    }

    setFile(selectedFile);
    setErrorMessage(null);
    setFileType(detected);

    if (detected === 'image') {
      const objectUrl = URL.createObjectURL(selectedFile);
      setFilePreviewUrl(prev => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return objectUrl;
      });
    } else {
      setFilePreviewUrl(prev => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return null;
      });
    }
  };

  // Prevent browser/iframe from navigating to dropped files anywhere in the window while modal is open,
  // and support clipboard image paste (Ctrl+V / Cmd+V).
  useEffect(() => {
    const preventWindowDrag = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
    };
    const preventWindowDrop = (e: DragEvent) => {
      e.preventDefault();
    };
    const handleWindowPaste = (e: ClipboardEvent) => {
      if (isProcessing) return;
      const pastedFile = e.clipboardData?.files?.[0];
      if (pastedFile) {
        handleSelectFile(pastedFile);
        return;
      }
      const items = e.clipboardData?.items;
      if (items) {
        for (let i = 0; i < items.length; i++) {
          if (items[i].type.startsWith('image/')) {
            const f = items[i].getAsFile();
            if (f) {
              handleSelectFile(f);
              break;
            }
          }
        }
      }
    };

    window.addEventListener('dragover', preventWindowDrag);
    window.addEventListener('drop', preventWindowDrop);
    window.addEventListener('paste', handleWindowPaste);
    return () => {
      window.removeEventListener('dragover', preventWindowDrag);
      window.removeEventListener('drop', preventWindowDrop);
      window.removeEventListener('paste', handleWindowPaste);
    };
  }, [isProcessing]);

  useEffect(() => {
    return () => {
      if (filePreviewUrl && filePreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(filePreviewUrl);
      }
    };
  }, [filePreviewUrl]);

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isProcessing) return;
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
    dragCounterRef.current += 1;
    setDragActive(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isProcessing) return;
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
    if (!dragActive) {
      setDragActive(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setDragActive(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setDragActive(false);
    if (isProcessing) return;

    const { file: droppedFile, error } = await extractDroppedScorebookFile(e.dataTransfer);
    if (droppedFile) {
      handleSelectFile(droppedFile);
    } else if (error) {
      setErrorMessage(error);
    }
  };

  const handleProcessAndUpload = async () => {
    if (!selectedGame) {
      setErrorMessage('Por favor selecciona el partido correspondiente.');
      return;
    }
    if (!file) {
      setErrorMessage('Por favor selecciona o arrastra el archivo del libro (foto, PDF o Excel).');
      return;
    }

    setIsProcessing(true);
    setErrorMessage(null);

    try {
      // Step 1: Process file
      setProcessingStep('1/3 Procesando archivo del libro (imagen, PDF o Excel)...');
      const processed = await processScorebookFile(file);

      // Step 2: Ensure rosters & send to AI
      const isPitch = category === 'pitching';
      setProcessingStep(
        isPitch
          ? '2/3 Analizando conteo de lanzamientos y pitcheo de lanzadores con IA...'
          : '2/3 Extrayendo jugadores y cruzando con cédulas oficiales con IA...'
      );
      const uploaderName = userProfile?.displayName || userProfile?.email || 'Jefe de Categoría';

      // Ensure rosters are fully loaded before calling AI analysis
      let currentHomeRoster = homeRoster;
      let currentAwayRoster = awayRoster;
      if (currentHomeRoster.length === 0 || currentAwayRoster.length === 0) {
        setProcessingStep('1/3 Obteniendo cédulas oficiales de los equipos...');
        try {
          const [loadedHome, loadedAway] = await Promise.all([
            fetchTeamRoster(selectedGame.homeTeamId, selectedGame.homeTeamName, teams),
            fetchTeamRoster(selectedGame.awayTeamId, selectedGame.awayTeamName, teams)
          ]);
          currentHomeRoster = loadedHome;
          currentAwayRoster = loadedAway;
          setHomeRoster(loadedHome);
          setAwayRoster(loadedAway);
        } catch (rosterErr) {
          console.warn('Could not pre-fetch rosters, continuing with current rosters:', rosterErr);
        }
      }

      // Send to /api/analyze-scorebook with official rosters, cache-busting, and retry resilience
      let aiResult: any = null;
      let lastAiError: any = null;
      const MAX_AI_ATTEMPTS = 3;

      for (let attempt = 1; attempt <= MAX_AI_ATTEMPTS; attempt++) {
        try {
          setProcessingStep(
            attempt === 1
              ? (isPitch
                  ? '2/3 Analizando conteo de lanzamientos y pitcheo con IA...'
                  : '2/3 Extrayendo jugadores y estadísticas de bateo con IA...')
              : `2/3 Reintentando lectura con IA (intento ${attempt} de ${MAX_AI_ATTEMPTS})...`
          );

          const response = await fetch(`/api/analyze-scorebook?_t=${Date.now()}`, {
            method: 'POST',
            cache: 'no-store',
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': 'no-cache, no-store, must-revalidate',
              'Pragma': 'no-cache',
            },
            body: JSON.stringify({
              image: processed.dataUrl,
              fileName: processed.fileName,
              homeTeamName: selectedGame.homeTeamName,
              awayTeamName: selectedGame.awayTeamName,
              homeRoster: currentHomeRoster.map(p => ({ id: p.id, name: p.name, number: p.number, position: p.position, notes: p.notes })),
              awayRoster: currentAwayRoster.map(p => ({ id: p.id, name: p.name, number: p.number, position: p.position, notes: p.notes })),
              bookCategory: category,
              targetTeamType: targetTeam,
            }),
          });

          const parsed = await parseApiResponse(response, 'Error al analizar el libro de anotación.');
          if (parsed && parsed.success && parsed.data) {
            aiResult = parsed;
            break;
          }
        } catch (aiErr: any) {
          lastAiError = aiErr;
          console.warn(`Intento ${attempt} de análisis IA falló:`, aiErr?.message || aiErr);
          if (attempt < MAX_AI_ATTEMPTS) {
            await new Promise((r) => setTimeout(r, 1800));
          }
        }
      }

      setProcessingStep(
        aiResult
          ? (isPitch
              ? '3/3 Verificando conteo de lanzamientos y enlazando con cédula oficial...'
              : '3/3 Verificando que el 100% de los jugadores de las cédulas aparezcan...')
          : '3/3 Guardando archivo del libro de anotación de manera segura...'
      );

      const targetSheetKey = category === 'batting'
        ? (targetTeam === 'away' ? 'awayBatting' : 'homeBatting')
        : (targetTeam === 'away' ? 'awayPitching' : 'homePitching');
      const nowIso = new Date().toISOString();

      const updatePayload: Partial<Game> = {
        bookImageUrl: '', // ALWAYS empty in main game doc: overwrites & removes any legacy huge base64 strings!
        bookUploadedAt: nowIso,
        bookUploadedBy: uploaderName || 'Jefe de Categoría',
        bookFileName: processed.fileName || 'libro_anotacion',
        bookFileType: processed.fileType || 'image',
      };

      // CRITICAL: If AI could not extract the book after all retries, DO NOT OVERWRITE with zeroes!
      if (!aiResult || !aiResult.data) {
        await saveScorebookFile(selectedGame.id, targetSheetKey, {
          fileUrl: processed.dataUrl,
          fileName: processed.fileName || `libro_${category}_${targetTeam}`,
          fileType: processed.fileType || 'image',
          uploadedAt: nowIso,
          uploadedBy: uploaderName,
          category,
          teamType: targetTeam,
          teamName: targetTeam === 'away' ? selectedGame.awayTeamName : selectedGame.homeTeamName,
        });

        const cleanScorebooksForMainDoc: Record<string, any> = sanitizeScorebooksForMainDoc(selectedGame.scorebooks);
        cleanScorebooksForMainDoc[targetSheetKey] = {
          hasFile: true,
          fileName: processed.fileName || `libro_${category}_${targetTeam}`,
          fileType: processed.fileType || 'image',
          uploadedAt: nowIso,
          uploadedBy: uploaderName,
          category,
          teamType: targetTeam,
          teamName: targetTeam === 'away' ? selectedGame.awayTeamName : selectedGame.homeTeamName,
        };
        updatePayload.scorebooks = cleanFirestoreData(cleanScorebooksForMainDoc);

        const gameRef = doc(db, 'games', selectedGame.id);
        await updateDoc(gameRef, cleanFirestoreData(updatePayload));
        const updatedGame: Game = {
          ...selectedGame,
          ...updatePayload,
          bookImageUrl: processed.dataUrl,
        };
        onSuccess(updatedGame);
        setErrorMessage(
          `El archivo del libro se guardó correctamente, pero el servicio de lectura no pudo procesar las estadísticas en este momento (${lastAiError?.message || 'Servicio de IA ocupado'}). Tus estadísticas anteriores NO fueron modificadas ni puestas en ceros. Puedes abrir el partido para reintentar la lectura con IA.`
        );
        setIsProcessing(false);
        return;
      }

      const aiData = aiResult?.data;
      let resolvedTargetTeamForScore: 'away' | 'home' | undefined = targetTeam;

      const battingLocks = {
        away: isTeamBoxScoreLocked(selectedGame, 'away', 'batting'),
        home: isTeamBoxScoreLocked(selectedGame, 'home', 'batting'),
      };
      const pitchingLocks = {
        away: isTeamBoxScoreLocked(selectedGame, 'away', 'pitching'),
        home: isTeamBoxScoreLocked(selectedGame, 'home', 'pitching'),
      };

      const executeSaveAfterLockCheck = async (allowUnlockTargetTeams: boolean) => {
        const innerPayload: Partial<Game> = { ...updatePayload };

        if (category === 'batting') {
          let extractedBoxScore: GameBoxScoreData = {
            teams: aiData?.teams || [],
            detectedAt: nowIso,
            detectedBy: uploaderName,
            generalNotes: aiData?.generalNotes || '',
            finalScore: aiData?.finalScore || undefined,
            winningPitcher: aiData?.winningPitcher?.name || undefined,
            losingPitcher: aiData?.losingPitcher?.name || undefined,
            savePitcher: aiData?.savePitcher?.name || undefined,
          };

          extractedBoxScore = reconcileBoxScore(
            extractedBoxScore,
            selectedGame.homeTeamName,
            selectedGame.awayTeamName,
            currentHomeRoster,
            currentAwayRoster
          );

          const effectiveLocks = allowUnlockTargetTeams
            ? {
                away: resolvedTargetTeamForScore === 'away' ? false : battingLocks.away,
                home: resolvedTargetTeamForScore === 'home' ? false : battingLocks.home,
              }
            : battingLocks;

          const baseExistingBox: GameBoxScoreData | undefined =
            allowUnlockTargetTeams && selectedGame.boxScore?.teams
              ? {
                  ...selectedGame.boxScore,
                  teams: selectedGame.boxScore.teams.map(t =>
                    t.teamType === resolvedTargetTeamForScore ? { ...t, locked: false } : t
                  ),
                }
              : selectedGame.boxScore;

          const resolvedTargets = resolveUploadedSheetTargets({
            category: 'batting',
            requestedTeam: targetTeam,
            extractedBoxScore,
            existingBoxScore: baseExistingBox,
            lockedTeams: effectiveLocks,
          });
          resolvedTargetTeamForScore = resolvedTargets.mergeTargetTeam;

          // If target team(s) are locked and user hasn't confirmed unlocking them, stop and ask!
          const targetTeamsList: ('away' | 'home')[] = resolvedTargets.mergeTargetTeam
            ? [resolvedTargets.mergeTargetTeam]
            : ['away', 'home'];
          const allTargetsLocked = !allowUnlockTargetTeams && targetTeamsList.every(t => battingLocks[t]);

          if (allTargetsLocked) {
            const primaryTeam = targetTeamsList[0];
            const lockedBoxTeam = selectedGame.boxScore?.teams?.find(t => t.teamType === primaryTeam);
            const lockedTeamName =
              lockedBoxTeam?.teamName ||
              (primaryTeam === 'home' ? selectedGame.homeTeamName : selectedGame.awayTeamName);
            setPendingLockedOverwrite({
              teamName: lockedTeamName,
              teamType: primaryTeam,
              categoryLabel: 'Box Score Bateo',
              lockedBy: lockedBoxTeam?.lockedBy,
              onConfirmOverwrite: async () => {
                await executeSaveAfterLockCheck(true);
              },
            });
            return;
          }

          // Never erase the other team's or any locked team's scorebook!
          const finalBoxScore = mergeBoxScores(baseExistingBox, extractedBoxScore, resolvedTargets.mergeTargetTeam, effectiveLocks);
          innerPayload.boxScore = cleanFirestoreData(finalBoxScore);

          for (const actualKey of resolvedTargets.actualKeys) {
            const actualTeamType = actualKey === 'homeBatting' ? 'home' : 'away';
            const actualTeamName = actualTeamType === 'away' ? selectedGame.awayTeamName : selectedGame.homeTeamName;
            await saveScorebookFile(selectedGame.id, actualKey, {
              fileUrl: processed.dataUrl,
              fileName: processed.fileName || `libro_batting_${actualTeamType}`,
              fileType: processed.fileType || 'image',
              uploadedAt: nowIso,
              uploadedBy: uploaderName,
              category: 'batting',
              teamType: actualTeamType,
              teamName: actualTeamName,
            });
          }

          const syncedScorebooks = buildSyncedScorebooks({
            existingScorebooks: selectedGame.scorebooks,
            actualKeys: resolvedTargets.actualKeys,
            requestedKey: targetSheetKey,
            wasInverted: resolvedTargets.wasInverted,
            fileMeta: {
              fileName: processed.fileName || `libro_batting_${resolvedTargets.mergeTargetTeam || targetTeam}`,
              fileType: processed.fileType || 'image',
              uploadedAt: nowIso,
              uploadedBy: uploaderName,
            },
            awayTeamName: selectedGame.awayTeamName,
            homeTeamName: selectedGame.homeTeamName,
            mergedBoxScore: finalBoxScore,
          });
          innerPayload.scorebooks = cleanFirestoreData(syncedScorebooks);

          // If pitch count data appears in batting sheet, save it too (respecting pitching locks)
          if (Array.isArray(aiData?.pitchers) && aiData.pitchers.length > 0) {
            const battingPitchingData: GamePitchingData = {
              teams: [
                {
                  teamName: selectedGame.awayTeamName,
                  teamType: 'away',
                  pitchers: aiData.pitchers.filter((p: any) => p.teamType === 'away' || !p.teamType),
                  totalPitches: aiData.pitchers.filter((p: any) => p.teamType === 'away' || !p.teamType).reduce((acc: number, p: any) => acc + (p.pitches || 0), 0)
                },
                {
                  teamName: selectedGame.homeTeamName,
                  teamType: 'home',
                  pitchers: aiData.pitchers.filter((p: any) => p.teamType === 'home'),
                  totalPitches: aiData.pitchers.filter((p: any) => p.teamType === 'home').reduce((acc: number, p: any) => acc + (p.pitches || 0), 0)
                }
              ],
              detectedAt: nowIso,
              detectedBy: uploaderName,
            };
            let reconciledFromBatting = reconcilePitchingBoxScore(
              battingPitchingData,
              selectedGame.homeTeamName,
              selectedGame.awayTeamName,
              currentHomeRoster,
              currentAwayRoster
            );
            reconciledFromBatting = mergePitchingBoxScores(selectedGame.pitchingBoxScore, reconciledFromBatting, resolvedTargets.mergeTargetTeam, pitchingLocks);
            innerPayload.pitchingBoxScore = cleanFirestoreData(reconciledFromBatting);
          }

          innerPayload.boxScoreLocks = cleanFirestoreData(
            buildBoxScoreLocksMap(
              finalBoxScore,
              innerPayload.pitchingBoxScore || selectedGame.pitchingBoxScore,
              {
                ...selectedGame.boxScoreLocks,
                ...(allowUnlockTargetTeams && resolvedTargetTeamForScore
                  ? { [`${resolvedTargetTeamForScore}Batting`]: false }
                  : {}),
              }
            )
          );
        } else {
          let extractedPitching: GamePitchingData = {
            teams: aiData?.teams || [],
            detectedAt: nowIso,
            detectedBy: uploaderName,
            generalNotes: aiData?.generalNotes || '',
            finalScore: aiData?.finalScore || undefined,
            winningPitcher: aiData?.winningPitcher?.name || undefined,
            losingPitcher: aiData?.losingPitcher?.name || undefined,
            savePitcher: aiData?.savePitcher?.name || undefined,
          };

          extractedPitching = reconcilePitchingBoxScore(
            extractedPitching,
            selectedGame.homeTeamName,
            selectedGame.awayTeamName,
            currentHomeRoster,
            currentAwayRoster
          );

          const effectivePitchLocks = allowUnlockTargetTeams
            ? {
                away: resolvedTargetTeamForScore === 'away' ? false : pitchingLocks.away,
                home: resolvedTargetTeamForScore === 'home' ? false : pitchingLocks.home,
              }
            : pitchingLocks;

          const baseExistingPitch: GamePitchingData | undefined =
            allowUnlockTargetTeams && selectedGame.pitchingBoxScore?.teams
              ? {
                  ...selectedGame.pitchingBoxScore,
                  teams: selectedGame.pitchingBoxScore.teams.map(t =>
                    t.teamType === resolvedTargetTeamForScore ? { ...t, locked: false } : t
                  ),
                }
              : selectedGame.pitchingBoxScore;

          const resolvedTargets = resolveUploadedSheetTargets({
            category: 'pitching',
            requestedTeam: targetTeam,
            extractedPitching,
            existingPitching: baseExistingPitch,
            lockedTeams: effectivePitchLocks,
          });
          resolvedTargetTeamForScore = resolvedTargets.mergeTargetTeam;

          const targetTeamsList: ('away' | 'home')[] = resolvedTargets.mergeTargetTeam
            ? [resolvedTargets.mergeTargetTeam]
            : ['away', 'home'];
          const allTargetsLocked = !allowUnlockTargetTeams && targetTeamsList.every(t => pitchingLocks[t]);

          if (allTargetsLocked) {
            const primaryTeam = targetTeamsList[0];
            const lockedPitchTeam = selectedGame.pitchingBoxScore?.teams?.find(t => t.teamType === primaryTeam);
            const lockedTeamName =
              lockedPitchTeam?.teamName ||
              (primaryTeam === 'home' ? selectedGame.homeTeamName : selectedGame.awayTeamName);
            setPendingLockedOverwrite({
              teamName: lockedTeamName,
              teamType: primaryTeam,
              categoryLabel: 'Lanzamientos / Pitcheo',
              lockedBy: lockedPitchTeam?.lockedBy,
              onConfirmOverwrite: async () => {
                await executeSaveAfterLockCheck(true);
              },
            });
            return;
          }

          const mergedPitching = mergePitchingBoxScores(baseExistingPitch, extractedPitching, resolvedTargets.mergeTargetTeam, effectivePitchLocks);
          innerPayload.pitchingBoxScore = cleanFirestoreData(mergedPitching);

          for (const actualKey of resolvedTargets.actualKeys) {
            const actualTeamType = actualKey === 'homePitching' ? 'home' : 'away';
            const actualTeamName = actualTeamType === 'away' ? selectedGame.awayTeamName : selectedGame.homeTeamName;
            await saveScorebookFile(selectedGame.id, actualKey, {
              fileUrl: processed.dataUrl,
              fileName: processed.fileName || `libro_pitching_${actualTeamType}`,
              fileType: processed.fileType || 'image',
              uploadedAt: nowIso,
              uploadedBy: uploaderName,
              category: 'pitching',
              teamType: actualTeamType,
              teamName: actualTeamName,
            });
          }

          const syncedScorebooks = buildSyncedScorebooks({
            existingScorebooks: selectedGame.scorebooks,
            actualKeys: resolvedTargets.actualKeys,
            requestedKey: targetSheetKey,
            wasInverted: resolvedTargets.wasInverted,
            fileMeta: {
              fileName: processed.fileName || `libro_pitching_${resolvedTargets.mergeTargetTeam || targetTeam}`,
              fileType: processed.fileType || 'image',
              uploadedAt: nowIso,
              uploadedBy: uploaderName,
            },
            awayTeamName: selectedGame.awayTeamName,
            homeTeamName: selectedGame.homeTeamName,
            mergedBoxScore: selectedGame.boxScore,
          });
          innerPayload.scorebooks = cleanFirestoreData(syncedScorebooks);
          innerPayload.boxScoreLocks = cleanFirestoreData(
            buildBoxScoreLocksMap(
              selectedGame.boxScore,
              mergedPitching,
              {
                ...selectedGame.boxScoreLocks,
                ...(allowUnlockTargetTeams && resolvedTargetTeamForScore
                  ? { [`${resolvedTargetTeamForScore}Pitching`]: false }
                  : {}),
              }
            )
          );
        }

        // 1. EXTRACT AND SET FINAL SCORE ON THE GAME (respecting score lock)
        let proposedScore: { away: number; home: number } | null = null;
        let setsCompleted = false;
        const extFinalScore = aiData?.finalScore;
        if (
          extFinalScore &&
          typeof extFinalScore.awayScore === 'number' &&
          typeof extFinalScore.homeScore === 'number' &&
          (extFinalScore.awayScore > 0 || extFinalScore.homeScore > 0)
        ) {
          proposedScore = {
            away: extFinalScore.awayScore,
            home: extFinalScore.homeScore,
          };
          setsCompleted = true;
        } else if (category === 'batting' && innerPayload.boxScore?.teams) {
          const awayT = innerPayload.boxScore.teams.find(t => t.teamType === 'away');
          const homeT = innerPayload.boxScore.teams.find(t => t.teamType === 'home');
          if (awayT && homeT && (awayT.totals?.r > 0 || homeT.totals?.r > 0)) {
            proposedScore = {
              away: awayT.totals?.r || 0,
              home: homeT.totals?.r || 0,
            };
            setsCompleted = true;
          } else if (resolvedTargetTeamForScore === 'away' && awayT && typeof awayT.totals?.r === 'number') {
            proposedScore = {
              away: awayT.totals.r,
              home: selectedGame.score?.home ?? 0,
            };
          } else if (resolvedTargetTeamForScore === 'home' && homeT && typeof homeT.totals?.r === 'number') {
            proposedScore = {
              away: selectedGame.score?.away ?? 0,
              home: homeT.totals.r,
            };
          }
        }

        const wasLocked = isScoreLocked(selectedGame);
        if (proposedScore && !wasLocked) {
          innerPayload.score = proposedScore;
          innerPayload.scoreLocked = true;
          innerPayload.scoreLockedAt = nowIso;
          innerPayload.scoreLockedBy = uploaderName;
        }
        if (setsCompleted) {
          innerPayload.status = 'completed';
        }

        // 2. EXTRACT AND SET WINNING PITCHER ON THE GAME (Strict validation, no assumptions)
        const extractedWinPitcher =
          aiData?.winningPitcher?.name ||
          innerPayload.pitchingBoxScore?.winningPitcher ||
          innerPayload.boxScore?.winningPitcher;

        if (
          extractedWinPitcher &&
          extractedWinPitcher !== '-' &&
          extractedWinPitcher !== '?' &&
          !extractedWinPitcher.toLowerCase().includes('no ident') &&
          !extractedWinPitcher.toLowerCase().includes('desconocido') &&
          !extractedWinPitcher.toLowerCase().includes('ilegible')
        ) {
          innerPayload.winningPitcher = extractedWinPitcher;
        }

        const extractedLosePitcher =
          aiData?.losingPitcher?.name ||
          innerPayload.pitchingBoxScore?.losingPitcher ||
          innerPayload.boxScore?.losingPitcher;

        if (
          extractedLosePitcher &&
          extractedLosePitcher !== '-' &&
          extractedLosePitcher !== '?' &&
          !extractedLosePitcher.toLowerCase().includes('no ident') &&
          !extractedLosePitcher.toLowerCase().includes('desconocido') &&
          !extractedLosePitcher.toLowerCase().includes('ilegible')
        ) {
          innerPayload.losingPitcher = extractedLosePitcher;
        }

        const extractedSavePitcher =
          aiData?.savePitcher?.name ||
          innerPayload.pitchingBoxScore?.savePitcher ||
          innerPayload.boxScore?.savePitcher;

        if (extractedSavePitcher && extractedSavePitcher !== '-' && !extractedSavePitcher.toLowerCase().includes('no ident')) {
          innerPayload.savePitcher = extractedSavePitcher;
        }

        // Step 3: Save to Firestore
        const gameRef = doc(db, 'games', selectedGame.id);
        await updateDoc(gameRef, cleanFirestoreData(innerPayload));

        const updatedGame: Game = {
          ...selectedGame,
          ...innerPayload,
          bookImageUrl: processed.dataUrl,
        };

        const currentAway = selectedGame.score?.away ?? 0;
        const currentHome = selectedGame.score?.home ?? 0;
        if (
          wasLocked &&
          proposedScore &&
          (proposedScore.away !== currentAway || proposedScore.home !== currentHome)
        ) {
          setPendingScoreConfirm({
            proposedAway: proposedScore.away,
            proposedHome: proposedScore.home,
            updatedGame,
          });
          return;
        }

        onSuccess(updatedGame);
      };

      await executeSaveAfterLockCheck(false);
    } catch (err: any) {
      console.error('Error uploading and processing scorebook:', err);
      setErrorMessage(err.message || 'Error inesperado al procesar el libro de anotación.');
    } finally {
      setIsProcessing(false);
      setProcessingStep('');
    }
  };

  return (
    <div
      className="fixed inset-0 bg-slate-950/85 backdrop-blur-md z-50 flex items-center justify-center p-3 sm:p-4"
      onDragOver={(e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(e) => {
        e.preventDefault();
      }}
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0, y: 15 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        exit={{ scale: 0.95, opacity: 0, y: 15 }}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`bg-white dark:bg-slate-900 border-2 rounded-[2.5rem] p-6 sm:p-8 max-w-2xl w-full shadow-2xl max-h-[92vh] flex flex-col space-y-6 text-slate-900 dark:text-white transition-colors ${
          dragActive
            ? 'border-indigo-500 ring-4 ring-indigo-500/20'
            : 'border-slate-200 dark:border-slate-800'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-indigo-600/10 text-indigo-600 flex items-center justify-center">
              <BookOpen className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-xl font-black uppercase tracking-tight">
                  Subir Libro <span className="text-indigo-600">de Anotación</span>
                </h3>
                <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 text-[10px] font-black uppercase tracking-wider">
                  Jefe de Categoría
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                Genera el Box Score oficial vinculado al 100% con las cédulas de Equipos.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isProcessing}
            className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 transition-all cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-6 overflow-y-auto pr-1">
          {/* 1. Game Selection */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-black uppercase tracking-widest text-slate-400 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                <span>1. Partido Seleccionado para Subir Libro</span>
              </label>
              {availableGames.length > 1 && (
                <button
                  type="button"
                  onClick={() => setShowGamePicker(!showGamePicker)}
                  className="text-[10px] font-bold text-indigo-600 hover:text-indigo-700 underline cursor-pointer"
                >
                  {showGamePicker ? 'Ocultar selector' : 'Cambiar de partido'}
                </button>
              )}
            </div>

            {selectedGame && (
              <div className="p-3.5 bg-gradient-to-r from-indigo-50/90 to-violet-50/90 dark:from-indigo-950/40 dark:to-violet-950/40 border-2 border-indigo-500/30 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-black uppercase tracking-wider">
                      {selectedGame.category || 'Categoría'}
                    </span>
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                      Jornada {selectedGame.jornada || 1}
                    </span>
                    {selectedGame.field && (
                      <span className="text-xs text-slate-400">
                        • {selectedGame.field}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2.5 text-sm sm:text-base font-black text-slate-900 dark:text-white truncate">
                    <span className="truncate">{selectedGame.awayTeamName}</span>
                    <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-black uppercase px-1.5 py-0.5 bg-indigo-100 dark:bg-indigo-900/60 rounded">VS</span>
                    <span className="truncate">{selectedGame.homeTeamName}</span>
                  </div>
                </div>
                {hasUploadedBooks(selectedGame) && (
                  <span className="self-start sm:self-center px-2 py-0.5 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 text-[10px] font-black uppercase">
                    Libro cargado
                  </span>
                )}
              </div>
            )}

            {(!selectedGame || showGamePicker) && (
              <select
                value={selectedGameId}
                onChange={(e) => setSelectedGameId(e.target.value)}
                disabled={isProcessing}
                className="w-full bg-slate-50 dark:bg-slate-800/80 border-2 border-slate-200 dark:border-slate-700/80 rounded-2xl px-4 py-3 text-xs font-bold focus:outline-none focus:border-indigo-600 transition-all text-slate-800 dark:text-white"
              >
                {availableGames.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.awayTeamName} vs {g.homeTeamName} • {g.category || 'Categoría'} • Jornada {g.jornada || 1} {g.status === 'completed' ? `(Marcador: ${g.score?.away ?? 0}-${g.score?.home ?? 0})` : '(Programado)'} {hasUploadedBooks(g) ? '✓ (Tiene Libro)' : ''}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Roster Match Preview */}
          {selectedGame && (
            <div className="bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <span className="flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-indigo-600" />
                  Cédulas Oficiales Registradas
                </span>
                {loadingRosters ? (
                  <span className="flex items-center gap-1 text-indigo-600 text-[10px]">
                    <Loader2 className="w-3 h-3 animate-spin" /> Cargando...
                  </span>
                ) : (
                  <span className="text-emerald-600 dark:text-emerald-400 text-[10px]">
                    {awayRoster.length + homeRoster.length} jugadores en total
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                {/* Away Team Cédula */}
                <div className="p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold truncate text-slate-900 dark:text-white">{selectedGame.awayTeamName} (Visitante)</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${awayRoster.length > 0 ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'bg-rose-500/10 text-rose-500'}`}>
                      {awayRoster.length} en cédula
                    </span>
                  </div>
                  {awayRoster.length === 0 ? (
                    <p className="text-[10px] text-rose-500 font-medium">Sin cédula en Equipos. Sube su cédula en Equipos para enlazar nombres.</p>
                  ) : (
                    <p className="text-[10px] text-slate-400 truncate">
                      {awayRoster.slice(0, 3).map(p => p.name).join(', ')}{awayRoster.length > 3 ? '...' : ''}
                    </p>
                  )}
                </div>

                {/* Home Team Cédula */}
                <div className="p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold truncate text-slate-900 dark:text-white">{selectedGame.homeTeamName} (Local)</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${homeRoster.length > 0 ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'bg-rose-500/10 text-rose-500'}`}>
                      {homeRoster.length} en cédula
                    </span>
                  </div>
                  {homeRoster.length === 0 ? (
                    <p className="text-[10px] text-rose-500 font-medium">Sin cédula en Equipos. Sube su cédula en Equipos para enlazar nombres.</p>
                  ) : (
                    <p className="text-[10px] text-slate-400 truncate">
                      {homeRoster.slice(0, 3).map(p => p.name).join(', ')}{homeRoster.length > 3 ? '...' : ''}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 2. Selector de los 4 Libros por Partido */}
          {selectedGame && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-black uppercase tracking-widest text-slate-400 flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-indigo-600" />
                  <span>2. Selecciona la Hoja a Subir (4 Libros por Partido)</span>
                </label>
                <span className="text-[10px] font-black uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                  {category === 'batting' ? '⚾ Bateo' : '🎯 Conteo de Lanzamientos'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {/* 1. Bateo Visitante */}
                <button
                  type="button"
                  onClick={() => {
                    setCategory('batting');
                    setTargetTeam('away');
                  }}
                  className={`p-3 rounded-2xl border-2 text-left transition-all flex flex-col justify-between cursor-pointer ${
                    category === 'batting' && targetTeam === 'away'
                      ? 'border-indigo-600 bg-indigo-50/90 dark:bg-indigo-950/50 shadow-md shadow-indigo-600/10'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-base">⚾</span>
                      <span className="text-xs font-black uppercase text-slate-900 dark:text-white">1. Bateo Visitante</span>
                    </div>
                    <div className="flex items-center gap-1">
                      {isTeamBoxScoreLocked(selectedGame, 'away', 'batting') && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                          <Lock className="w-2.5 h-2.5" />
                          Lock
                        </span>
                      )}
                      {isSheetUploaded(selectedGame, 'awayBatting') ? (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                          ✓ Subido
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-slate-100 dark:bg-slate-800 text-slate-400">
                          Pendiente
                        </span>
                      )}
                    </div>
                  </div>
                  <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 truncate mt-1">
                    {selectedGame.awayTeamName}
                  </p>
                </button>

                {/* 2. Lanzamientos Visitante */}
                <button
                  type="button"
                  onClick={() => {
                    setCategory('pitching');
                    setTargetTeam('away');
                  }}
                  className={`p-3 rounded-2xl border-2 text-left transition-all flex flex-col justify-between cursor-pointer ${
                    category === 'pitching' && targetTeam === 'away'
                      ? 'border-indigo-600 bg-indigo-50/90 dark:bg-indigo-950/50 shadow-md shadow-indigo-600/10'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-base">🎯</span>
                      <span className="text-xs font-black uppercase text-slate-900 dark:text-white">2. Lanzamientos Visitante</span>
                    </div>
                    <div className="flex items-center gap-1">
                      {isTeamBoxScoreLocked(selectedGame, 'away', 'pitching') && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                          <Lock className="w-2.5 h-2.5" />
                          Lock
                        </span>
                      )}
                      {isSheetUploaded(selectedGame, 'awayPitching') ? (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                          ✓ Subido
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-slate-100 dark:bg-slate-800 text-slate-400">
                          Pendiente
                        </span>
                      )}
                    </div>
                  </div>
                  <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 truncate mt-1">
                    Lanzadores de {selectedGame.awayTeamName}
                  </p>
                </button>

                {/* 3. Bateo Local */}
                <button
                  type="button"
                  onClick={() => {
                    setCategory('batting');
                    setTargetTeam('home');
                  }}
                  className={`p-3 rounded-2xl border-2 text-left transition-all flex flex-col justify-between cursor-pointer ${
                    category === 'batting' && targetTeam === 'home'
                      ? 'border-indigo-600 bg-indigo-50/90 dark:bg-indigo-950/50 shadow-md shadow-indigo-600/10'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-base">⚾</span>
                      <span className="text-xs font-black uppercase text-slate-900 dark:text-white">3. Bateo Local</span>
                    </div>
                    <div className="flex items-center gap-1">
                      {isTeamBoxScoreLocked(selectedGame, 'home', 'batting') && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                          <Lock className="w-2.5 h-2.5" />
                          Lock
                        </span>
                      )}
                      {isSheetUploaded(selectedGame, 'homeBatting') ? (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                          ✓ Subido
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-slate-100 dark:bg-slate-800 text-slate-400">
                          Pendiente
                        </span>
                      )}
                    </div>
                  </div>
                  <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 truncate mt-1">
                    {selectedGame.homeTeamName}
                  </p>
                </button>

                {/* 4. Lanzamientos Local */}
                <button
                  type="button"
                  onClick={() => {
                    setCategory('pitching');
                    setTargetTeam('home');
                  }}
                  className={`p-3 rounded-2xl border-2 text-left transition-all flex flex-col justify-between cursor-pointer ${
                    category === 'pitching' && targetTeam === 'home'
                      ? 'border-indigo-600 bg-indigo-50/90 dark:bg-indigo-950/50 shadow-md shadow-indigo-600/10'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-base">🎯</span>
                      <span className="text-xs font-black uppercase text-slate-900 dark:text-white">4. Lanzamientos Local</span>
                    </div>
                    <div className="flex items-center gap-1">
                      {isTeamBoxScoreLocked(selectedGame, 'home', 'pitching') && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                          <Lock className="w-2.5 h-2.5" />
                          Lock
                        </span>
                      )}
                      {isSheetUploaded(selectedGame, 'homePitching') ? (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                          ✓ Subido
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-slate-100 dark:bg-slate-800 text-slate-400">
                          Pendiente
                        </span>
                      )}
                    </div>
                  </div>
                  <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 truncate mt-1">
                    Lanzadores de {selectedGame.homeTeamName}
                  </p>
                </button>
              </div>

              {isTeamBoxScoreLocked(selectedGame, targetTeam, category) && (
                <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200 font-medium">
                  <Lock className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  <span>
                    El Box Score de <strong>{targetTeam === 'away' ? selectedGame.awayTeamName : selectedGame.homeTeamName}</strong> está bloqueado con candado (🔒). No se modificará ni se borrará a menos que confirmes abrir su candado.
                  </span>
                </div>
              )}
            </div>
          )}

          {/* 3. File Selection Zone */}
          <div className="space-y-2">
            <label className="text-[11px] font-black uppercase tracking-widest text-slate-400 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5 text-indigo-600" />
                3. Archivo de la Hoja ({category === 'batting' ? 'Bateo' : 'Lanzamientos'} • {targetTeam === 'away' ? selectedGame?.awayTeamName : selectedGame?.homeTeamName})
              </span>
              <span className="text-[10px] text-indigo-600 font-bold">Acepta JPG, PNG, PDF, XLSX, XLS</span>
            </label>

            <input
              type="file"
              ref={fileInputRef}
              onChange={(e) => {
                if (e.target.files && e.target.files[0]) {
                  handleSelectFile(e.target.files[0]);
                }
                e.target.value = '';
              }}
              accept="image/*,application/pdf,.pdf,.xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
              className="hidden"
            />

            {!file ? (
              <div
                onClick={() => fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-3xl p-8 text-center cursor-pointer transition-all flex flex-col items-center justify-center space-y-3 ${
                  dragActive
                    ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40 scale-[0.99]'
                    : 'border-slate-200 dark:border-slate-800 hover:border-indigo-600/50 bg-slate-50/50 dark:bg-slate-800/20'
                }`}
              >
                <div className="flex items-center justify-center gap-3 pointer-events-none">
                  <div className="w-12 h-12 rounded-2xl bg-indigo-600/10 text-indigo-600 flex items-center justify-center">
                    <ImageIcon className="w-6 h-6" />
                  </div>
                  <div className="w-12 h-12 rounded-2xl bg-rose-600/10 text-rose-600 flex items-center justify-center">
                    <FileText className="w-6 h-6" />
                  </div>
                  <div className="w-12 h-12 rounded-2xl bg-emerald-600/10 text-emerald-600 flex items-center justify-center">
                    <FileSpreadsheet className="w-6 h-6" />
                  </div>
                </div>
                <div className="space-y-1 pointer-events-none">
                  <p className="text-sm font-black uppercase tracking-tight text-slate-800 dark:text-slate-200">
                    {dragActive ? 'Suelta la imagen o archivo aquí' : 'Haz clic, arrastra o pega tu archivo aquí'}
                  </p>
                  <p className="text-xs text-slate-400 font-medium">
                    Foto o escaneo del libro físico, documento PDF o archivo de Excel
                  </p>
                </div>
                <span className="px-4 py-2 bg-indigo-600 text-white rounded-xl text-xs font-bold shadow-md shadow-indigo-600/20 pointer-events-none">
                  Explorar Archivos
                </span>
              </div>
            ) : (
              <div
                className={`border-2 rounded-2xl p-4 bg-slate-50 dark:bg-slate-800/40 flex items-center justify-between gap-4 transition-all ${
                  dragActive
                    ? 'border-dashed border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/30'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                    fileType === 'pdf' ? 'bg-rose-500/10 text-rose-600' :
                    fileType === 'excel' ? 'bg-emerald-500/10 text-emerald-600' :
                    'bg-indigo-500/10 text-indigo-600'
                  }`}>
                    {fileType === 'pdf' ? <FileText className="w-6 h-6" /> :
                     fileType === 'excel' ? <FileSpreadsheet className="w-6 h-6" /> :
                     filePreviewUrl ? (
                       <img src={filePreviewUrl} alt="Preview" className="w-10 h-10 object-cover rounded-xl" />
                     ) : (
                       <ImageIcon className="w-6 h-6" />
                     )}
                  </div>
                  <div className="min-w-0">
                    <h5 className="text-xs font-bold truncate text-slate-900 dark:text-white">{file.name}</h5>
                    <p className="text-[10px] text-slate-400 uppercase tracking-widest font-bold">
                      {(file.size / 1024).toFixed(1)} KB • {fileType?.toUpperCase()} {dragActive ? '• Suelta para reemplazar' : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (filePreviewUrl && filePreviewUrl.startsWith('blob:')) {
                      URL.revokeObjectURL(filePreviewUrl);
                    }
                    setFile(null);
                    setFilePreviewUrl(null);
                    setFileType(null);
                  }}
                  className="px-3 py-1.5 text-xs font-bold text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-xl transition-all"
                >
                  Cambiar
                </button>
              </div>
            )}
          </div>

          {/* Golden Rule Notice */}
          <div className="p-3.5 bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800/60 rounded-2xl text-xs space-y-2 text-indigo-950 dark:text-indigo-200">
            <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-[10px] text-indigo-700 dark:text-indigo-400">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Regla Oficial de Lectura del Libro (Anotaciones con Pluma)</span>
            </div>
            <ul className="text-[11px] leading-relaxed opacity-95 list-disc list-inside space-y-1">
              <li>
                <strong>Fuente oficial:</strong> Se toman los datos escritos con pluma en el lado derecho de la hoja (ej. <code className="px-1 py-0.5 bg-white dark:bg-slate-800 rounded font-black text-indigo-600">2-0</code> o <code className="px-1 py-0.5 bg-white dark:bg-slate-800 rounded font-black text-indigo-600">2x0</code> = 2 turnos al bat y 0 hits).
              </li>
              <li>
                <strong>Cálculo:</strong> Turnos (AB) es el 1.ᵉʳ número, Hits (H) el 2.º número, y AVG = H / AB. Se detectan marcas de <strong>HR</strong> o jonrón.
              </li>
              <li>
                <strong>Actualización integral:</strong> El escore final y el pitcher ganador se actualizan automáticamente en <em>Partidos</em>, <em>Resultados</em> y estadísticas individuales sin duplicar registros.
              </li>
            </ul>
          </div>

          {/* Error Message */}
          {errorMessage && (
            <div className="p-3.5 bg-rose-500/10 border border-rose-500/20 rounded-2xl flex items-center gap-2.5 text-xs text-rose-600 dark:text-rose-400 font-bold">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Processing Status */}
          {isProcessing && (
            <div className="p-4 bg-indigo-600/10 border border-indigo-600/20 rounded-2xl space-y-2 text-center">
              <div className="flex items-center justify-center gap-2 text-indigo-600 dark:text-indigo-400 font-bold text-xs uppercase tracking-wider">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{processingStep}</span>
              </div>
              <p className="text-[10px] text-slate-400">
                La inteligencia artificial está leyendo las líneas de bateo y cruzándolas con las cédulas oficiales...
              </p>
            </div>
          )}
        </div>

        {/* Modal Footer Actions */}
        <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            disabled={isProcessing}
            onClick={onClose}
            className="px-5 py-3 rounded-2xl text-xs font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-all cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!file || !selectedGame || isProcessing}
            onClick={handleProcessAndUpload}
            className="flex items-center gap-2 px-6 py-3 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-2xl text-xs font-black uppercase tracking-wider transition-all shadow-xl shadow-indigo-600/20 active:scale-95 cursor-pointer"
          >
            {isProcessing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{category === 'batting' ? 'Procesando Bateo...' : 'Procesando Lanzamientos...'}</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>{category === 'batting' ? 'Subir Libro de Bateo' : 'Subir Libro de Lanzamientos'}</span>
              </>
            )}
          </button>
        </div>
      </motion.div>

      <ScoreChangeConfirmModal
        isOpen={Boolean(pendingScoreConfirm && selectedGame)}
        mode="change"
        awayTeamName={selectedGame?.awayTeamName || 'Visitante'}
        homeTeamName={selectedGame?.homeTeamName || 'Local'}
        currentAwayScore={selectedGame?.score?.away ?? 0}
        currentHomeScore={selectedGame?.score?.home ?? 0}
        proposedAwayScore={pendingScoreConfirm?.proposedAway}
        proposedHomeScore={pendingScoreConfirm?.proposedHome}
        reason="El libro digitalizado reporta un marcador distinto al score bloqueado (Lock). El Box Score ya se guardó, pero el marcador oficial no se moverá sin tu confirmación."
        isSubmitting={savingScoreConfirm}
        onConfirm={async (finalAway, finalHome) => {
          if (!pendingScoreConfirm) return;
          setSavingScoreConfirm(true);
          try {
            const nowIso = new Date().toISOString();
            const updaterName = userProfile?.displayName || userProfile?.email || 'Anotador';
            const scorePatch: Partial<Game> = {
              score: { away: finalAway, home: finalHome },
              scoreLocked: true,
              scoreLockedAt: nowIso,
              scoreLockedBy: updaterName,
              status: 'completed',
            };
            await updateDoc(doc(db, 'games', pendingScoreConfirm.updatedGame.id), cleanFirestoreData(scorePatch));
            const finalGame: Game = {
              ...pendingScoreConfirm.updatedGame,
              ...scorePatch,
            };
            setPendingScoreConfirm(null);
            onSuccess(finalGame);
          } catch (err) {
            console.error('Error updating confirmed score:', err);
          } finally {
            setSavingScoreConfirm(false);
          }
        }}
        onCancel={() => {
          if (!pendingScoreConfirm) return;
          const preservedGame = pendingScoreConfirm.updatedGame;
          setPendingScoreConfirm(null);
          onSuccess(preservedGame);
        }}
      />

      <BoxScoreLockConfirmModal
        isOpen={Boolean(pendingLockedOverwrite)}
        mode="overwrite_locked"
        teamName={pendingLockedOverwrite?.teamName || ''}
        teamSideLabel={pendingLockedOverwrite?.teamType === 'home' ? 'Local' : 'Visitante'}
        categoryLabel={pendingLockedOverwrite?.categoryLabel || 'Box Score Bateo'}
        lockedBy={pendingLockedOverwrite?.lockedBy}
        isSubmitting={confirmingLockedOverwrite}
        onConfirm={async () => {
          if (!pendingLockedOverwrite) return;
          setConfirmingLockedOverwrite(true);
          try {
            const fn = pendingLockedOverwrite.onConfirmOverwrite;
            setPendingLockedOverwrite(null);
            await fn();
          } finally {
            setConfirmingLockedOverwrite(false);
          }
        }}
        onCancel={() => {
          setPendingLockedOverwrite(null);
        }}
      />
    </div>
  );
}
