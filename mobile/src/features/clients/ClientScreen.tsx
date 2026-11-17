import { useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { endpoints2, keys2 } from '@/api/endpoints2';
import { useClient } from '@/api/queries2';
import type { ClientDetail, ConsentKind } from '@/api/types';
import { toast } from '@/components/Sheet';
import { ConfirmCard, EmptyState, ErrorState, errorMessage, Group, IconButton, LinkButton, Page, Row, SectionLabel, SkeletonRows } from '@/components/ui';
import { CONSENT_KINDS, canSendMarketing, withdraw } from '@/lib/decisions';
import { formatMoney, formatShortDate, toDate } from '@/lib/format';
import { t, useLocale, type MessageKey } from '@/lib/i18n';
import { whatsappDigits } from '@/lib/phone';
import { font, gutter, radius, useTheme } from '@/theme';
import { DossierRow } from '../dossiers/DossierRow';

/**
 * Fiche client (spec M14, mockup Client): dossiers, money, conversations and the consents of law
 * 09-08 with their date and source; « Retirer » is logged and applied at once to every send.
 */
export function ClientScreen() {
  const locale = useLocale();
  const th = useTheme();
  const nav = useNavigation();
  const qc = useQueryClient();
  const { id } = useRoute().params as { id: string };
  const q = useClient(id);
  const [confirm, setConfirm] = useState<ConsentKind | null>(null);
  const [busy, setBusy] = useState(false);
  const c = q.data;

  const doWithdraw = async (kind: ConsentKind) => {
    if (!c) return;
    setBusy(true);
    const before = c;
    qc.setQueryData<ClientDetail>(keys2.client(id), { ...c, consents: withdraw(c.consents, kind, new Date().toISOString()) });
    try {
      const res = await endpoints2.withdrawConsent(id, kind);
      qc.setQueryData<ClientDetail>(keys2.client(id), (old) => (old ? { ...old, consents: res.consents } : old));
      toast(t('client.withdrawn'));
      setConfirm(null);
    } catch (e) {
      qc.setQueryData(keys2.client(id), before);
      toast(errorMessage(e) ?? t('error.generic'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  if ((q.error as { kind?: string } | null)?.kind === 'not_found') {
    return (
      <Page testID="client.screen">
        <EmptyState title={t('error.notFound')} testID="client.notFound" />
      </Page>
    );
  }
  const due = c ? c.dossiers.filter((d) => d.kind === 'reservation' && d.stage !== 'cancelled').reduce((s, d) => s + Math.max(0, d.total - d.paid), 0) : 0;
  const wa = whatsappDigits(c?.phone);

  return (
    <Page
      testID="client.screen"
      eyebrow={c ? t('client.since', { year: toDate(c.createdAt).getFullYear() }) : undefined}
      title={c?.name}
      right={
        c?.phone ? (
          <>
            <IconButton name="phone" label={t('dossier.call')} testID="client.header.call" onPress={() => void Linking.openURL(`tel:${c.phone}`)} />
            {wa ? <IconButton name="whatsapp" tone="ink" label={t('dossier.whatsapp')} testID="client.header.whatsapp" onPress={() => void Linking.openURL(`https://wa.me/${wa}`)} /> : null}
          </>
        ) : undefined
      }
    >
      {!c ? (
        q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} testID="client.error" /> : <SkeletonRows count={4} testID="client.loading" />
      ) : (
        <>
          <View testID="client.stats" style={{ flexDirection: 'row', gap: 8, marginHorizontal: gutter, marginBottom: 18 }}>
            {[
              [String(c.dossiers.filter((d) => d.kind === 'reservation').length), t('client.trips')],
              [formatMoney(c.totalSpent, locale), t('client.spent')],
              [formatMoney(due, locale), t('client.due')],
            ].map(([v, l]) => (
              <View key={l} style={{ flex: 1, backgroundColor: th.plate, borderRadius: radius.md, padding: 12 }}>
                <Text style={[font.figure, { fontSize: 17, color: th.text }]}>{v}</Text>
                <Text style={[font.small, { color: th.muted }]}>{l}</Text>
              </View>
            ))}
          </View>

          <SectionLabel label={t('client.dossiers')} />
          {c.dossiers.length ? (
            <Group testID="client.dossiers">
              {c.dossiers.map((d, i) => (
                <DossierRow key={d.id} d={d} locale={locale} testPrefix="client" last={i === c.dossiers.length - 1} onPress={(x) => (nav.navigate as (n: string, p: object) => void)(x.kind === 'prospect' ? 'Prospect' : 'Dossier', { id: x.id })} />
              ))}
            </Group>
          ) : (
            <EmptyState title={t('dossiers.empty')} testID="client.dossiers.empty" />
          )}

          {c.conversations.length ? (
            <>
              <SectionLabel label={t('client.conversations')} />
              <Group testID="client.conversations">
                {c.conversations.map((v, i) => (
                  <Row key={v.id} testID={`client.conversation.${v.id}`} title={v.channel === 'whatsapp' ? 'WhatsApp' : 'Chat'} caption={v.summary} onPress={() => (nav.navigate as (n: string, p: object) => void)('Conversation', { id: v.id })} last={i === c.conversations.length - 1} />
                ))}
              </Group>
            </>
          ) : null}

          <SectionLabel label={t('client.consents')} />
          <Group testID="client.consents">
            {CONSENT_KINDS.map((k, i) => {
              const s = c.consents[k.field] as { granted: boolean; at: string | null; source: string | null; withdrawnAt?: string | null };
              const caption = s.granted
                ? s.at
                  ? t('client.consentGranted', { date: formatShortDate(s.at), source: s.source ?? '—' })
                  : t('client.consentGrantedNoDate', { source: s.source ?? '—' })
                : s.withdrawnAt
                  ? t('client.consentWithdrawn', { date: formatShortDate(s.withdrawnAt) })
                  : t('client.consentNo');
              return (
                <Row
                  key={k.kind}
                  testID={`client.consent.${k.kind}`}
                  title={`${t(`client.consent.${k.kind}` as MessageKey)} ${s.granted ? '✓' : '✗'}`}
                  caption={caption}
                  captionTone={s.granted ? 'green' : 'muted'}
                  trailing={s.granted ? <LinkButton title={t('client.withdraw')} tone="danger" testID={`client.consent.${k.kind}.withdraw`} onPress={() => setConfirm(k.kind)} /> : null}
                  last={i === CONSENT_KINDS.length - 1}
                />
              );
            })}
          </Group>
          {!canSendMarketing(c.consents, 'whatsapp') && !canSendMarketing(c.consents, 'email') ? (
            <Text testID="client.marketingBlocked" style={[font.small, { color: th.muted, marginHorizontal: gutter + 4, marginTop: -12, marginBottom: 14 }]}>
              {t('client.marketingBlocked')}
            </Text>
          ) : null}
          {confirm ? (
            <ConfirmCard
              testID="client.withdraw"
              danger
              title={t('client.withdrawTitle', { kind: t(`client.consent.${confirm}` as MessageKey) })}
              body={t('client.withdrawBody')}
              confirm={t('client.withdraw')}
              loading={busy}
              onConfirm={() => void doWithdraw(confirm)}
              onCancel={() => setConfirm(null)}
            />
          ) : null}

          {c.notes.length ? (
            <>
              <SectionLabel label={t('client.notes')} />
              <View testID="client.notes" style={{ marginHorizontal: gutter + 4, gap: 6 }}>
                {c.notes.map((n, i) => (
                  <Text key={i} style={[font.caption, { color: th.textSoft }]}>
                    {n.text}
                    {n.at ? ` · ${formatShortDate(n.at)}` : ''}
                  </Text>
                ))}
              </View>
            </>
          ) : null}
        </>
      )}
    </Page>
  );
}
