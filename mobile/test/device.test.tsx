import { describe, expect, it } from 'vitest';
import { Text, TextInput } from 'react-native';
import { keyboardBehavior, Page } from '@/components/ui';
import { Sheet, ToastHost, toast, toastTestID } from '@/components/Sheet';
import { byId, flush, render } from './harness';

/**
 * Findings of the Maestro runs on the Android emulator (Android 14, edge-to-edge): the keyboard
 * hid forms and footers, and error toasts answered to the id flows wait for on success.
 */
describe('clavier (Android edge-to-edge)', () => {
  it('les écrans se décalent au-dessus du clavier sur Android comme sur iOS', () => {
    expect(keyboardBehavior('android')).toBe('padding');
    expect(keyboardBehavior('ios')).toBe('padding');
    expect(keyboardBehavior('web')).toBeUndefined();
  });
  it('Page et Sheet sont des KeyboardAvoidingView actives', async () => {
    const r = await render(
      <Page testID="form.screen" footer={<Text>OK</Text>}>
        <TextInput testID="form.input" accessibilityLabel="Champ" />
      </Page>,
    );
    const page = r.root.findAll((n) => (n.type as unknown) === 'KeyboardAvoidingView' && n.props.testID === 'form.screen');
    expect(page).toHaveLength(1);
    expect(page[0].props.behavior).toBe('padding');
    const s = await render(
      <Sheet open onClose={() => undefined} testID="form.sheet" label="Formulaire">
        <TextInput testID="form.sheet.input" accessibilityLabel="Champ" />
      </Sheet>,
    );
    const avoid = s.root.findAll((n) => (n.type as unknown) === 'KeyboardAvoidingView');
    expect(avoid.map((n) => n.props.behavior)).toEqual(['padding']);
  });
});

describe('toasts : succès et erreur ont des identifiants distincts', () => {
  it('« app.toast » pour un succès, « app.toast.error » pour une erreur', async () => {
    expect(toastTestID('ok')).toBe('app.toast');
    expect(toastTestID('error')).toBe('app.toast.error');
    const r = await render(<ToastHost />);
    toast('Échec de l’envoi', { tone: 'error' });
    await flush();
    expect(byId(r, 'app.toast.error')).toHaveLength(1);
    expect(byId(r, 'app.toast')).toHaveLength(0);
    toast('Envoyé');
    await flush();
    expect(byId(r, 'app.toast')).toHaveLength(1);
  });
});
