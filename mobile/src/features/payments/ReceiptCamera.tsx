import { useRef, useState } from 'react';
import { ActivityIndicator, Modal, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { Button, IconButton } from '@/components/ui';
import { t } from '@/lib/i18n';
import { font, gutter } from '@/theme';

export const MAX_SIDE = 1600;

/** The resize that keeps the longer side within 1600 px (never upscales). Pure, tested. */
export function fitWithin(width: number, height: number, max = MAX_SIDE): { width: number } | { height: number } | null {
  if (width <= max && height <= max) return null;
  return width >= height ? { width: max } : { height: max };
}

/**
 * The receipt photo (lazy-loaded with the camera module: spec §7). The picture is re-encoded as
 * JPEG ≤ 1600 px, which drops the EXIF block (location, device), and kept by the queue in the
 * app's own folder: never the gallery.
 */
export default function ReceiptCamera({ onDone, onClose }: { onDone: (uri: string) => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const camera = useRef<CameraView>(null);
  const [permission, request] = useCameraPermissions();
  const [busy, setBusy] = useState(false);

  const shoot = async () => {
    if (!camera.current || busy) return;
    setBusy(true);
    try {
      const pic = await camera.current.takePictureAsync({ quality: 0.85, exif: false, skipProcessing: false });
      if (!pic) return;
      const resize = fitWithin(pic.width, pic.height);
      const out = await manipulateAsync(pic.uri, resize ? [{ resize }] : [], { compress: 0.8, format: SaveFormat.JPEG });
      onDone(out.uri);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen">
      <View testID="camera.screen" style={{ flex: 1, backgroundColor: '#0F0D0B' }}>
        {permission?.granted ? (
          <CameraView ref={camera} style={{ flex: 1 }} facing="back" />
        ) : (
          <View style={{ flex: 1, justifyContent: 'center', padding: gutter, gap: 16 }}>
            <Text style={[font.body, { color: '#FFFFFF', textAlign: 'center' }]}>{t('camera.permission')}</Text>
            <Button title={t('camera.allow')} onPress={() => void request()} testID="camera.permission.allow" />
          </View>
        )}
        <View style={{ position: 'absolute', top: insets.top + 8, start: 16 }}>
          <IconButton name="close" label={t('common.close')} testID="camera.header.close" onPress={onClose} />
        </View>
        {permission?.granted ? (
          <View style={{ position: 'absolute', bottom: insets.bottom + 24, start: gutter, end: gutter }}>
            {busy ? <ActivityIndicator color="#FFFFFF" /> : <Button title={t('camera.shoot')} icon="camera" onPress={shoot} testID="camera.shoot.button" />}
          </View>
        ) : null}
      </View>
    </Modal>
  );
}
