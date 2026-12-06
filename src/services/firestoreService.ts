import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { AudioHistoryItem, EngineId, StudioProject, VoicePreset } from '../shared/types';
import { clampNumber, isValidDocumentId } from '../shared/validation';

function tsToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

export async function ensureUserProfileInFirestore(user: User): Promise<void> {
  if (!user.uid || !isValidDocumentId(user.uid)) return;
  const profileRef = doc(db, 'users', user.uid);
  const privateRef = doc(db, 'users', user.uid, 'private', 'info');

  try {
    const existing = await getDoc(profileRef);
    if (!existing.exists()) {
      const batch = writeBatch(db);
      const displayName = (user.displayName || 'Studio Producer').slice(0, 100);
      const email = (user.email || 'producer@voiceforge.local').slice(0, 254);

      batch.set(profileRef, {
        ownerId: user.uid,
        displayName,
        defaultEngine: 'cloud_neural',
        defaultLanguage: 'en',
        preferredExportFormat: 'wav',
        preferredSampleRate: 48000,
        preferredBitDepth: 24,
        demoModeEnabled: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(privateRef, {
        ownerId: user.uid,
        email,
        voiceCloningPolicyAccepted: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
  }
}

export async function loadUserProjects(uid: string): Promise<StudioProject[]> {
  const path = 'projects';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId ?? uid),
        name: String(data.name ?? 'Untitled Project'),
        description: String(data.description ?? ''),
        engine: (data.engine ?? 'cloud_neural') as EngineId,
        language: String(data.language ?? 'en'),
        scriptText: String(data.scriptText ?? ''),
        status: data.status === 'archived' ? 'archived' : 'active',
        createdAt: tsToIso(data.createdAt),
        updatedAt: tsToIso(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveProjectToFirestore(
  uid: string,
  project: StudioProject,
  isNew: boolean
): Promise<void> {
  if (!isValidDocumentId(project.id)) return;
  const path = `projects/${project.id}`;
  const ref = doc(db, 'projects', project.id);

  try {
    if (isNew) {
      await setDoc(ref, {
        ownerId: uid,
        name: project.name.trim().slice(0, 120) || 'Untitled Project',
        description: project.description.slice(0, 500),
        engine: project.engine,
        language: project.language.slice(0, 16),
        scriptText: project.scriptText.slice(0, 20000),
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: project.name.trim().slice(0, 120) || 'Untitled Project',
        description: project.description.slice(0, 500),
        engine: project.engine,
        language: project.language.slice(0, 16),
        scriptText: project.scriptText.slice(0, 20000),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function loadUserPresets(uid: string): Promise<VoicePreset[]> {
  const path = 'presets';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId ?? uid),
        builtIn: false,
        name: String(data.name ?? 'Untitled Preset'),
        category: String(data.category ?? 'Custom'),
        description: String(data.description ?? ''),
        engine: (data.engine ?? 'cloud_neural') as EngineId,
        voiceModel: String(data.voiceModel ?? 'vf-cloud-kore'),
        genderTransform: (data.genderTransform ?? 'none') as VoicePreset['genderTransform'],
        pitch: clampNumber(Number(data.pitch ?? 0), -12, 12, 0),
        formant: clampNumber(Number(data.formant ?? 0), -10, 10, 0),
        speakingSpeed: clampNumber(Number(data.speakingSpeed ?? 1), 0.5, 2.0, 1),
        primaryEmotion: String(data.primaryEmotion ?? 'professional_narration'),
        emotionIntensity: clampNumber(Number(data.emotionIntensity ?? 65), 0, 100, 65),
        effects: [],
        mastering: { loudnessNormalization: true, targetLufs: -16, peakLimiting: true },
        tags: Array.isArray(data.tags) ? data.tags.slice(0, 10).map(String) : [],
        updatedAt: tsToIso(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function savePresetToFirestore(uid: string, preset: VoicePreset, isNew: boolean): Promise<void> {
  if (!isValidDocumentId(preset.id)) return;
  const path = `presets/${preset.id}`;
  const ref = doc(db, 'presets', preset.id);
  const safeTags = preset.tags
    .filter((t) => typeof t === 'string' && t.trim().length > 0)
    .map((t) => t.trim().slice(0, 32))
    .slice(0, 10);

  try {
    if (isNew) {
      await setDoc(ref, {
        ownerId: uid,
        name: preset.name.trim().slice(0, 100) || 'Custom Preset',
        category: preset.category.trim().slice(0, 60) || 'Custom',
        description: preset.description.slice(0, 400),
        engine: preset.engine,
        voiceModel: preset.voiceModel.slice(0, 120),
        genderTransform: preset.genderTransform.slice(0, 60),
        pitch: clampNumber(preset.pitch, -12, 12, 0),
        formant: clampNumber(preset.formant, -10, 10, 0),
        speakingSpeed: clampNumber(preset.speakingSpeed, 0.5, 2.0, 1),
        primaryEmotion: preset.primaryEmotion.slice(0, 60),
        emotionIntensity: clampNumber(preset.emotionIntensity, 0, 100, 65),
        tags: safeTags,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: preset.name.trim().slice(0, 100) || 'Custom Preset',
        category: preset.category.trim().slice(0, 60) || 'Custom',
        description: preset.description.slice(0, 400),
        engine: preset.engine,
        voiceModel: preset.voiceModel.slice(0, 120),
        genderTransform: preset.genderTransform.slice(0, 60),
        pitch: clampNumber(preset.pitch, -12, 12, 0),
        formant: clampNumber(preset.formant, -10, 10, 0),
        speakingSpeed: clampNumber(preset.speakingSpeed, 0.5, 2.0, 1),
        primaryEmotion: preset.primaryEmotion.slice(0, 60),
        emotionIntensity: clampNumber(preset.emotionIntensity, 0, 100, 65),
        tags: safeTags,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deletePresetFromFirestore(presetId: string): Promise<void> {
  if (!isValidDocumentId(presetId)) return;
  const path = `presets/${presetId}`;
  try {
    await deleteDoc(doc(db, 'presets', presetId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadUserAudioHistory(uid: string): Promise<AudioHistoryItem[]> {
  const path = 'audioHistory';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId ?? uid),
        projectId: String(data.projectId ?? ''),
        title: String(data.title ?? 'Audio Render'),
        kind: (data.kind ?? 'tts') as AudioHistoryItem['kind'],
        engine: String(data.engine ?? 'cloud_neural'),
        voiceName: String(data.voiceName ?? 'Unknown'),
        format: (data.format ?? 'wav') as AudioHistoryItem['format'],
        durationSec: Number(data.durationSec ?? 0),
        sampleRate: (data.sampleRate ?? 48000) as AudioHistoryItem['sampleRate'],
        storageRef: String(data.storageRef ?? ''),
        createdAt: tsToIso(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteAudioHistoryFromFirestore(entryId: string): Promise<void> {
  if (!isValidDocumentId(entryId)) return;
  const path = `audioHistory/${entryId}`;
  try {
    await deleteDoc(doc(db, 'audioHistory', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
