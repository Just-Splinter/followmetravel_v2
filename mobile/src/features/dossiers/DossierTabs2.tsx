import { lazy, Suspense, useEffect, useState } from 'react';
import { Share, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import { usePreventScreenCapture } from 'expo-screen-capture';
import { endpoints } from '@/api/endpoints';
import { endpoints2, keys2 } from '@/api/endpoints2';
import { useRoles } from '@/api/queries';
import { useDocuments } from '@/api/queries2';
import type { DocumentFamily, DossierDetail, DossierDocument, Traveler } from '@/api/types';
import { Sheet, toast } from '@/components/Sheet';
import { Button, ConfirmCard, EmptyState, ErrorState, errorMessage, Group, LinkButton, Pill, Row, SectionLabel, SkeletonRows } from '@/components/ui';
import { daysUntil, formatFullDate } from '@/lib/format';
import { t, type MessageKey } from '@/lib/i18n';
import { can } from '@/lib/permissions';
import { font, gutter, useTheme, type Tone } from '@/theme';

const PhotoCamera = lazy(() => import('../payments/ReceiptCamera'));
const FAMILIES: DocumentFamily[] = ['agency', 'client', 'trip'];
const STATUS_TONE: Record<DossierDocument['status'], Tone> = { expected: 'amber', received: 'green', sent: 'blue' };

/** Groups the documents by family, in the mockup's order (U-DOC-01). Pure, tested. */
export function documentsByFamily(docs: DossierDocument[]) {
  return FAMILIES.map((family) => ({ family, items: docs.filter((d) => d.family === family) })).filter((g) => g.items.length);
}

/** Screenshots are blocked while passports or documents are on screen (spec §8). */
function NoCapture({ id }: { id: string }) {
  usePreventScreenCapture(id);
  return null;
}

// ---------------------------------------------------------------- travellers

/**
 * Voyageurs (spec M5): masked passports with validity; « Voir le numéro » shows it for 30 s
 * (audited by the API, memory only); « Demander au client » sends a secure link to the client
 * area; edit / scan in the traveller screen.
 */
export function TravelersTab2({ d }: { d: DossierDetail }) {
  const th = useTheme();
  const nav = useNavigation();
  const roles = useRoles();
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [requesting, setRequesting] = useState<Traveler | null>(null);
  const editable = can(roles, 'editDossier');
  const id = d.summary.id;
  useEffect(() => {
    if (!Object.keys(revealed).length) return;
    const timer = setTimeout(() => setRevealed({}), 30_000);
    return () => clearTimeout(timer);
  }, [revealed]);
  const reveal = async (tr: Traveler) => {
    try {
      const r = await endpoints2.revealPassport(id, tr.id);
      setRevealed((x) => ({ ...x, [tr.id]: r.passportNumber ?? '—' }));
      toast(t('dossier.revealed'));
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
    }
  };
  const request = async (tr: Traveler, channel?: 'whatsapp' | 'email', copy = false) => {
    try {
      const r = await endpoints2.requestPassport(id, tr.id, channel);
      if (copy) {
        await Clipboard.setStringAsync(r.url);
        toast(t('common.copied'));
      } else if (!channel) {
        await Share.share({ message: r.url });
      } else toast(t('dossier.requestSent'));
      setRequesting(null);
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
    }
  };
  const days = d.reservation.travelStart ? daysUntil(d.reservation.travelStart) : null;
  return (
    <>
      <NoCapture id="travelers" />
      {days !== null && days >= 0 ? <Text style={[font.caption, { color: th.textSoft, marginHorizontal: gutter + 4, marginBottom: 10 }]}>{t('dossier.departureIn', { days, months: 6 })}</Text> : null}
      <Group testID="dossier.travelers">
        {d.travelers.map((tr, i) => {
          const p = tr.passport;
          const status = !p.masked ? t('dossier.travelerPassportNone') : p.valid ? t('dossier.travelerPassportValid', { date: p.expiry ? formatFullDate(p.expiry) : '—' }) : t('dossier.travelerPassportInvalid', { reason: p.reason ?? '—' });
          return (
            <View key={tr.id} style={{ borderBottomWidth: i === d.travelers.length - 1 ? 0 : 1, borderBottomColor: th.hairline }}>
              <Row
                testID={`dossier.traveler.${tr.id}`}
                title={tr.fullName}
                caption={`${t(tr.type === 'child' ? 'dossier.travelerChild' : 'dossier.travelerAdult')} · ${status}`}
                captionTone={!p.masked || !p.valid ? 'amber' : 'muted'}
                trailing={revealed[tr.id] ? <Text testID={`dossier.traveler.${tr.id}.number`} style={[font.bodyStrong, { color: th.text }]}>{revealed[tr.id]}</Text> : p.masked ? <Text style={[font.captionMedium, { color: th.textSoft }]}>{p.masked}</Text> : <Pill label={t('departures.passportMissing')} tone="amber" />}
                onPress={editable ? () => (nav.navigate as (n: string, x: object) => void)('Traveler', { dossierId: id, travelerId: tr.id }) : undefined}
                last
              />
              {editable ? (
                <View style={{ flexDirection: 'row', gap: 16, paddingHorizontal: 16, paddingBottom: 10, flexWrap: 'wrap' }}>
                  {p.masked && can(roles, 'viewPassportClear') && !revealed[tr.id] ? <LinkButton title={t('dossier.reveal')} testID={`dossier.traveler.${tr.id}.reveal`} onPress={() => void reveal(tr)} /> : null}
                  {!p.masked || !p.valid ? <LinkButton title={t('dossier.scan')} testID={`dossier.traveler.${tr.id}.scan`} onPress={() => (nav.navigate as (n: string, x: object) => void)('Traveler', { dossierId: id, travelerId: tr.id })} /> : null}
                  {!p.masked || !p.valid ? <LinkButton title={t('dossier.requestPassport')} testID={`dossier.traveler.${tr.id}.request`} onPress={() => setRequesting(tr)} /> : null}
                </View>
              ) : null}
            </View>
          );
        })}
      </Group>
      {editable && d.reservation.totalPax > d.travelers.length ? (
        <View style={{ marginHorizontal: gutter, marginBottom: 12 }}>
          <Button title={t('dossier.addTraveler')} variant="tonal" testID="dossier.traveler.add" onPress={() => (nav.navigate as (n: string, x: object) => void)('Traveler', { dossierId: id, travelerId: null })} />
        </View>
      ) : null}
      <Text style={[font.small, { color: th.muted, marginHorizontal: gutter + 4 }]}>{t('dossier.travelersNote')}</Text>
      <Sheet open={!!requesting} onClose={() => setRequesting(null)} testID="dossier.request" label={t('dossier.requestPassport')}>
        <Text style={[font.title, { color: th.text, marginBottom: 12 }]}>{t('dossier.requestPassport')}</Text>
        <Group style={{ marginHorizontal: 0 }}>
          <Row testID="dossier.request.whatsapp" title={t('common.whatsapp')} onPress={() => requesting && void request(requesting, 'whatsapp')} />
          <Row testID="dossier.request.email" title={t('common.email')} onPress={() => requesting && void request(requesting, 'email')} />
          <Row testID="dossier.request.copy" title={t('common.copy')} onPress={() => requesting && void request(requesting, undefined, true)} />
          <Row testID="dossier.request.share" title={t('common.share')} onPress={() => requesting && void request(requesting)} last />
        </Group>
      </Sheet>
    </>
  );
}

// ---------------------------------------------------------------- documents

/** The upload key of an expected document: passport:<traveller>, tickets, voucher… (API ATTACH_KEY). */
export const attachKey = (doc: Pick<DossierDocument, 'key'>) => (/^(passport|visa|receipt|ticket|tickets|voucher|insurance|photo|other)(:[A-Za-z0-9_-]{1,40})?$/.test(doc.key) ? doc.key : 'other');

/**
 * Documents (spec M5, mockup Documents): by family, with their status; an expected document is
 * added by photo or file (sent to the dossier, nothing kept); « Envoyer le carnet » sends one
 * secure link to the client area.
 */
export function DocumentsTab2({ dossierId }: { dossierId: string }) {
  const th = useTheme();
  const qc = useQueryClient();
  const roles = useRoles();
  const q = useDocuments(dossierId);
  const [adding, setAdding] = useState<DossierDocument | null>(null);
  const [confirmPack, setConfirmPack] = useState(false);
  const [shooting, setShooting] = useState<DossierDocument | null>(null);
  const [busy, setBusy] = useState(false);
  const editable = can(roles, 'editDossier');

  const upload = async (doc: DossierDocument, uri: string, name: string, type: string, temporary: boolean) => {
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', { uri, name, type } as unknown as Blob);
      form.append('purpose', doc.key.startsWith('passport') ? 'passport' : 'document');
      form.append('reservationId', dossierId);
      const { id } = await endpoints.uploadFile(form);
      const list = await endpoints2.attachDocument(dossierId, attachKey(doc), id);
      qc.setQueryData(keys2.documents(dossierId), list);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(t('documents.attached'));
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
    } finally {
      if (temporary) await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
      setBusy(false);
      setAdding(null);
    }
  };
  const fromFile = async (doc: DossierDocument) => {
    const res = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true, multiple: false });
    if (res.canceled || !res.assets?.[0]) return;
    const a = res.assets[0];
    await upload(doc, a.uri, a.name ?? 'document', a.mimeType ?? 'application/octet-stream', true);
  };
  const sendPack = async () => {
    setBusy(true);
    try {
      await endpoints2.sendDocuments(dossierId);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toast(t('documents.packSent'));
      setConfirmPack(false);
      void qc.invalidateQueries({ queryKey: keys2.documents(dossierId) });
    } catch (e) {
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  if (!q.data) return q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="documents.error" /> : <SkeletonRows count={4} avatar={false} testID="documents.loading" />;
  const groups = documentsByFamily(q.data);
  return (
    <>
      <NoCapture id="documents" />
      {groups.length === 0 ? <EmptyState title={t('documents.empty')} testID="documents.empty" /> : null}
      {groups.map((g) => (
        <View key={g.family}>
          <SectionLabel label={t(`documents.family.${g.family}` as MessageKey)} />
          <Group testID={`documents.${g.family}`}>
            {g.items.map((doc, i) => (
              <Row
                key={doc.key}
                testID={`documents.item.${doc.key}`}
                title={doc.label}
                caption={doc.at ? formatFullDate(doc.at) : null}
                trailing={
                  <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    <Pill label={t(`documents.status.${doc.status}` as MessageKey)} tone={STATUS_TONE[doc.status]} />
                    {editable && doc.status === 'expected' && g.family !== 'agency' ? <LinkButton title={t('documents.add')} testID={`documents.item.${doc.key}.add`} onPress={() => setAdding(doc)} /> : null}
                  </View>
                }
                last={i === g.items.length - 1}
              />
            ))}
          </Group>
        </View>
      ))}
      {editable ? (
        confirmPack ? (
          <ConfirmCard testID="documents.pack" title={t('documents.sendPackTitle')} body={t('documents.sendPackBody')} confirm={t('documents.sendPack')} loading={busy} onConfirm={() => void sendPack()} onCancel={() => setConfirmPack(false)} />
        ) : (
          <View style={{ marginHorizontal: gutter }}>
            <Button title={t('documents.sendPack')} testID="documents.sendPack" onPress={() => setConfirmPack(true)} />
          </View>
        )
      ) : null}
      <Sheet open={!!adding} onClose={() => setAdding(null)} testID="documents.addSheet" label={t('documents.add')}>
        <Text style={[font.title, { color: th.text, marginBottom: 12 }]}>{adding ? t('documents.addFor', { label: adding.label }) : ''}</Text>
        <Group style={{ marginHorizontal: 0 }}>
          <Row testID="documents.addSheet.camera" title={t('documents.fromCamera')} onPress={() => setShooting(adding)} />
          <Row testID="documents.addSheet.file" title={t('documents.fromFile')} onPress={() => adding && void fromFile(adding)} last />
        </Group>
      </Sheet>
      {shooting ? (
        <Suspense fallback={null}>
          <PhotoCamera
            onClose={() => setShooting(null)}
            onDone={(uri) => {
              const doc = shooting;
              setShooting(null);
              void upload(doc, uri, 'document.jpg', 'image/jpeg', true);
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}
