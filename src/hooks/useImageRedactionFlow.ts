import { useState, type ComponentProps } from 'react';
import type { ImageExportModal } from '../components/ImageExportModal';
import type { ImageRedactionWorkspace } from '../components/ImageRedactionWorkspace';
import {
  analyzeImageFile,
  mergeOcrImageBoxes,
  rotateImageBoxes90,
  rotateImageSession90,
  type ImageRedactionBox,
  type ImageRedactionCategory,
  type ImageRedactionVisualMode,
  type ImageRotationDirection,
  type ImageSessionInfo,
  type NormalizedImageRect,
} from '../utils/memoriaVivaImageRedactor';
import type { RedactionProfile } from '../utils/memoriaVivaXlsxRedactor';
import { triggerDownload } from './useOfficeRedactionFlow';

export interface UseImageRedactionFlowOptions {
  profile: RedactionProfile;
  auxDiscenteNamesText: string;
  auxDocenteNamesText: string;
  parsedAuxDiscenteNames: string[];
  parsedAuxDocenteNames: string[];
  setAuxDiscenteNamesText: (text: string) => void;
  setLoading: (loading: boolean) => void;
  setErrorMessage: (message: string | null) => void;
  setStatusNotice: (message: string | null) => void;
  clearOtherFlows: () => void;
}

export function useImageRedactionFlow({
  profile,
  auxDiscenteNamesText,
  auxDocenteNamesText,
  parsedAuxDiscenteNames,
  parsedAuxDocenteNames,
  setAuxDiscenteNamesText,
  setLoading,
  setErrorMessage,
  setStatusNotice,
  clearOtherFlows,
}: UseImageRedactionFlowOptions) {
  // Isolated Image irreversible redaction state
  const [imageSession, setImageSession] = useState<ImageSessionInfo | null>(null);
  const [imageBoxes, setImageBoxes] = useState<ImageRedactionBox[]>([]);
  const [imageUndoStack, setImageUndoStack] = useState<ImageRedactionBox[][]>([]);
  const [imageExportModalOpen, setImageExportModalOpen] = useState<boolean>(false);

  const clearImageFlow = () => {
    setImageSession((prev) => {
      if (prev?.previewObjectUrl) URL.revokeObjectURL(prev.previewObjectUrl);
      return null;
    });
    setImageBoxes([]);
    setImageUndoStack([]);
    setImageExportModalOpen(false);
  };

  const loadImageFile = async (
    bytes: Uint8Array,
    fileName: string,
    mimeType?: string
  ): Promise<boolean> => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const session = await analyzeImageFile(bytes, fileName, mimeType);
      clearOtherFlows();
      setImageSession((prev) => {
        if (prev?.previewObjectUrl) URL.revokeObjectURL(prev.previewObjectUrl);
        return session;
      });
      setImageBoxes([]);
      setImageUndoStack([]);
      setImageExportModalOpen(false);
      return true;
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Não foi possível carregar a imagem selecionada.'
      );
      return false;
    } finally {
      setLoading(false);
    }
  };

  const handleAddImageBox = (
    rect: NormalizedImageRect,
    category: ImageRedactionCategory,
    visualMode: ImageRedactionVisualMode,
    showLegend: boolean
  ) => {
    const id = `img-box-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setImageUndoStack((stack) => [...stack.slice(-39), imageBoxes]);
    setImageBoxes((prev) => [
      ...prev,
      { id, rect, category, visualMode, showLegend, source: 'manual' },
    ]);
  };

  const handleAddOcrImageBoxes = (ocrBoxes: ImageRedactionBox[]) => {
    if (ocrBoxes.length === 0) return;
    setImageUndoStack((stack) => [...stack.slice(-39), imageBoxes]);
    setImageBoxes((prev) => mergeOcrImageBoxes(prev, ocrBoxes));
  };

  const handleUpdateImageBox = (
    boxId: string,
    patch: Partial<Pick<ImageRedactionBox, 'rect' | 'category' | 'visualMode' | 'showLegend'>>
  ) => {
    setImageUndoStack((stack) => [...stack.slice(-39), imageBoxes]);
    setImageBoxes((prev) =>
      prev.map((b) => (b.id === boxId ? { ...b, ...patch } : b))
    );
  };

  const handleDeleteImageBox = (boxId: string) => {
    setImageUndoStack((stack) => [...stack.slice(-39), imageBoxes]);
    setImageBoxes((prev) => prev.filter((b) => b.id !== boxId));
  };

  const handleUndoImageBox = () => {
    setImageUndoStack((stack) => {
      if (stack.length === 0) return stack;
      const previous = stack[stack.length - 1];
      setImageBoxes(previous);
      return stack.slice(0, -1);
    });
  };

  const handleClearAllImageBoxes = () => {
    if (imageBoxes.length === 0) return;
    setImageUndoStack((stack) => [...stack.slice(-39), imageBoxes]);
    setImageBoxes([]);
  };

  const handleRotateImage = async (direction: ImageRotationDirection) => {
    if (!imageSession) return;
    try {
      const rotated = await rotateImageSession90(imageSession, direction);
      const prevUrl = imageSession.previewObjectUrl;
      const hadBoxes = imageBoxes.length > 0;
      setImageSession(rotated);
      if (prevUrl && prevUrl !== rotated.previewObjectUrl) {
        URL.revokeObjectURL(prevUrl);
      }
      setImageBoxes((prev) => rotateImageBoxes90(prev, direction));
      setImageUndoStack((stack) =>
        stack.map((entry) => rotateImageBoxes90(entry, direction))
      );
      setStatusNotice(
        `Imagem rotacionada 90° em resolução nativa (${rotated.widthPx}×${rotated.heightPx} px)${
          hadBoxes ? ' — tarjas existentes realinhadas proporcionalmente' : ''
        }.`
      );
      window.setTimeout(() => setStatusNotice(null), 4000);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Falha ao rotacionar a imagem no canvas local.'
      );
    }
  };

  const handleNotifyImageExport = (message: string) => {
    setStatusNotice(message);
    window.setTimeout(() => setStatusNotice(null), 5000);
  };

  const getWorkspaceProps = (
    sidebarOpen: boolean
  ): ComponentProps<typeof ImageRedactionWorkspace> | null => {
    if (!imageSession) return null;
    return {
      session: imageSession,
      boxes: imageBoxes,
      canUndo: imageUndoStack.length > 0,
      sidebarOpen,
      profile,
      auxDiscenteNamesText,
      auxDocenteNamesText,
      parsedAuxDiscenteNames,
      parsedAuxDocenteNames,
      onChangeAuxDiscenteNamesText: setAuxDiscenteNamesText,
      onAddBox: handleAddImageBox,
      onAddOcrBoxes: handleAddOcrImageBoxes,
      onUpdateBox: handleUpdateImageBox,
      onDeleteBox: handleDeleteImageBox,
      onUndo: handleUndoImageBox,
      onClearAll: handleClearAllImageBoxes,
      onRotateImage: handleRotateImage,
      onOpenExport: () => setImageExportModalOpen(true),
    };
  };

  const getExportModalProps = (): ComponentProps<typeof ImageExportModal> | null => {
    if (!imageSession) return null;
    return {
      open: imageExportModalOpen,
      session: imageSession,
      boxes: imageBoxes,
      profile,
      discenteNames: parsedAuxDiscenteNames,
      preservedDocenteNames: parsedAuxDocenteNames,
      onClose: () => setImageExportModalOpen(false),
      onDownloadBytes: triggerDownload,
      onNotify: handleNotifyImageExport,
    };
  };

  return {
    imageSession,
    imageBoxes,
    imageUndoStack,
    imageExportModalOpen,
    setImageExportModalOpen,
    clearImageFlow,
    loadImageFile,
    handleAddImageBox,
    handleAddOcrImageBoxes,
    handleUpdateImageBox,
    handleDeleteImageBox,
    handleUndoImageBox,
    handleClearAllImageBoxes,
    handleRotateImage,
    handleNotifyImageExport,
    getWorkspaceProps,
    getExportModalProps,
  };
}
