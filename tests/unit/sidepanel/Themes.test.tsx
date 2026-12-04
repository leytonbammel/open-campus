import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import Themes from '../../../src/entrypoints/sidepanel/sections/Themes';
import { getSettings, updateSettings } from '../../../src/lib/storage/settings';
import { listThemes, saveTheme } from '../../../src/lib/storage/themes-store';
import { t } from '../../../src/lib/strings';
import { PRESETS } from '../../../src/lib/themes/presets';
import { exportThemeCode, exportThemeJson } from '../../../src/lib/themes/share';

const USER_THEME_ID = 'user:22222222-2222-4222-8222-222222222222';

function makeUserTheme(overrides: Partial<(typeof PRESETS)[number]> = {}) {
  return {
    ...PRESETS[0]!,
    id: USER_THEME_ID,
    name: 'My Custom',
    ...overrides,
  };
}

function getThemeRow(name: string): HTMLElement {
  const heading = screen.getByText(name);
  const row = heading.closest('li');
  if (!row) throw new Error(`Expected theme "${name}" to be rendered inside an <li>`);
  return row;
}

beforeEach(() => {
  fakeBrowser.reset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Themes section', () => {
  test('import bad text shows error and saves nothing', async () => {
    const beforeCount = (await listThemes()).length;
    render(<Themes />);

    await screen.findByText('Paper');

    const textarea = screen.getByRole('textbox', { name: /theme code or json/i });
    fireEvent.change(textarea, { target: { value: 'oc1:!!!' } });
    fireEvent.click(screen.getByRole('button', { name: /^import$/i }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(t.importErrors.unreadable);
    expect((await listThemes()).length).toBe(beforeCount);
  });

  test('import valid code adds and lists theme', async () => {
    render(<Themes />);
    await screen.findByText('Graphite');

    const code = exportThemeCode(PRESETS[5]!);
    const textarea = screen.getByRole('textbox', { name: /theme code or json/i });
    fireEvent.change(textarea, { target: { value: code } });
    fireEvent.click(screen.getByRole('button', { name: /^import$/i }));

    // Confirmation step appears before saving
    const saveBtn = await screen.findByRole('button', { name: /save theme/i });
    expect(screen.getByText('Graphite (2)')).toBeTruthy();
    expect((await listThemes()).some((th) => th.name === 'Graphite (2)')).toBe(false);

    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(getThemeRow('Graphite (2)')).toBeTruthy();
    });
    expect((await listThemes()).some((th) => th.name === 'Graphite (2)')).toBe(true);
  });

  test('import cancel saves nothing', async () => {
    const beforeCount = (await listThemes()).length;
    render(<Themes />);
    await screen.findByText('Paper');

    const textarea = screen.getByRole('textbox', { name: /theme code or json/i });
    fireEvent.change(textarea, { target: { value: exportThemeCode(PRESETS[0]!) } });
    fireEvent.click(screen.getByRole('button', { name: /^import$/i }));

    const cancelBtn = await screen.findByRole('button', { name: /^cancel$/i });
    fireEvent.click(cancelBtn);

    expect(screen.queryByRole('button', { name: /save theme/i })).toBeNull();
    expect((await listThemes()).length).toBe(beforeCount);
  });

  test('import confirmation lists image hosts when theme uses images', async () => {
    render(<Themes />);
    await screen.findByText('Paper');

    const themeWithImages = makeUserTheme({
      name: 'Scenic',
      sidebarStyle: { kind: 'image', url: 'https://cdn.example.org/sidebar.jpg' },
      cardImages: [
        'https://images.example.net/card1.png',
        'https://cdn.example.org/card2.png',
      ],
    });

    const textarea = screen.getByRole('textbox', { name: /theme code or json/i });
    fireEvent.change(textarea, { target: { value: exportThemeJson(themeWithImages) } });
    fireEvent.click(screen.getByRole('button', { name: /^import$/i }));

    await screen.findByRole('button', { name: /save theme/i });
    const warning = screen.getByText(/this theme loads images from:/i);
    expect(warning.textContent).toContain('cdn.example.org');
    expect(warning.textContent).toContain('images.example.net');
    expect(warning.textContent?.match(/cdn\.example\.org/g)?.length).toBe(1);
  });

  test('import invalid JSON shows mapped message with validator details secondary', async () => {
    render(<Themes />);
    await screen.findByText('Paper');

    const badTheme = { ...PRESETS[0]!, name: '' };
    const textarea = screen.getByRole('textbox', { name: /theme code or json/i });
    fireEvent.change(textarea, { target: { value: JSON.stringify(badTheme) } });
    fireEvent.click(screen.getByRole('button', { name: /^import$/i }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(t.importErrors.invalid);
    expect(alert.textContent).toContain('name:');
  });

  test('import unsupported version shows mapped message', async () => {
    render(<Themes />);
    await screen.findByText('Paper');

    const textarea = screen.getByRole('textbox', { name: /theme code or json/i });
    fireEvent.change(textarea, { target: { value: 'oc2:AAAA' } });
    fireEvent.click(screen.getByRole('button', { name: /^import$/i }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(t.importErrors['unsupported-version']);
  });

  test('import file rejects files over 100 KB without reading', async () => {
    render(<Themes />);
    await screen.findByText('Paper');

    const fileInput = screen.getByLabelText(/import from file/i) as HTMLInputElement;
    const textSpy = vi.fn().mockResolvedValue('{}');
    const bigFile = new File(['x'], 'huge.json', { type: 'application/json' });
    Object.defineProperty(bigFile, 'size', { value: 100 * 1024 + 1 });
    Object.defineProperty(bigFile, 'text', { value: textSpy });

    fireEvent.change(fileInput, { target: { files: [bigFile] } });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(t.importErrors['too-large']);
    expect(textSpy).not.toHaveBeenCalled();
  });

  test('import file accepts valid JSON and saves after confirmation', async () => {
    render(<Themes />);
    await screen.findByText('Paper');

    const fileInput = screen.getByLabelText(/import from file/i) as HTMLInputElement;
    const json = exportThemeJson(makeUserTheme({ name: 'From File' }));
    const file = new File([json], 'from-file.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: vi.fn().mockResolvedValue(json) });

    fireEvent.change(fileInput, { target: { files: [file] } });

    const saveBtn = await screen.findByRole('button', { name: /save theme/i });
    expect(screen.getByText('From File')).toBeTruthy();
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(getThemeRow('From File')).toBeTruthy();
    });
  });

  test('presets have no Delete button and no Edit button', async () => {
    const onEdit = vi.fn();
    render(<Themes onEdit={onEdit} />);
    await screen.findByText('Paper');

    const paperRow = getThemeRow('Paper');
    expect(within(paperRow).queryByRole('button', { name: /delete/i })).toBeNull();
    expect(within(paperRow).queryByRole('button', { name: /edit/i })).toBeNull();
  });

  test('user themes show Edit only when onEdit is provided', async () => {
    await saveTheme(makeUserTheme());
    const { rerender } = render(<Themes />);
    await screen.findByText('My Custom');

    expect(within(getThemeRow('My Custom')).queryByRole('button', { name: /edit/i })).toBeNull();

    const onEdit = vi.fn();
    rerender(<Themes onEdit={onEdit} />);
    const editBtn = within(getThemeRow('My Custom')).getByRole('button', { name: /edit/i });
    fireEvent.click(editBtn);
    expect(onEdit).toHaveBeenCalledWith(USER_THEME_ID);
  });

  test('delete asks to confirm', async () => {
    await saveTheme(makeUserTheme());
    render(<Themes />);
    await screen.findByText('My Custom');

    const row = getThemeRow('My Custom');
    fireEvent.click(within(row).getByRole('button', { name: /delete/i }));

    const dialog = await screen.findByRole('alertdialog');
    // Cancel keeps theme
    fireEvent.click(within(dialog).getByRole('button', { name: /cancel/i }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByText('My Custom')).toBeTruthy();

    // Confirm removes theme
    fireEvent.click(within(getThemeRow('My Custom')).getByRole('button', { name: /delete/i }));
    const confirmDialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: /confirm/i }));

    await waitFor(() => {
      expect(screen.queryByText('My Custom')).toBeNull();
    });
    expect((await listThemes()).some((th) => th.id === USER_THEME_ID)).toBe(false);
  });

  test('apply and duplicate work on themes', async () => {
    await updateSettings({ darkMode: 'never', themingEnabled: false });
    render(<Themes />);
    await screen.findByText('Meadow');

    const meadowRow = getThemeRow('Meadow');
    fireEvent.click(within(meadowRow).getByRole('button', { name: /apply/i }));

    await waitFor(async () => {
      expect(await getSettings()).toMatchObject({
        lightThemeId: 'preset:meadow',
        themingEnabled: true,
      });
    });

    fireEvent.click(within(meadowRow).getByRole('button', { name: /duplicate/i }));

    await waitFor(() => {
      expect(getThemeRow('Meadow copy')).toBeTruthy();
    });
  });

  test('export file downloads safe JSON filename and revokes object URL', async () => {
    await saveTheme(makeUserTheme({ name: 'My: Weird/Theme?' }));
    render(<Themes />);
    await screen.findByText('My: Weird/Theme?');

    const createObjectURL = vi.fn().mockReturnValue('blob:mock-url');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true, writable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true, writable: true });

    let clickedDownload = '';
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedDownload = this.download;
    });

    const row = getThemeRow('My: Weird/Theme?');
    fireEvent.click(within(row).getByRole('button', { name: /export file/i }));

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(clickedDownload).toBe('My-WeirdTheme.json');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
  });

  test('copy code copies to clipboard and falls back to read-only field on failure', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('secret-clip-err'));
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
      writable: true,
    });

    render(<Themes />);
    await screen.findByText('Paper');

    const paperRow = getThemeRow('Paper');
    const copyBtn = within(paperRow).getByRole('button', { name: /copy code/i });
    fireEvent.click(copyBtn);

    const status = await screen.findByRole('status');
    expect(status.textContent).toContain(t.themes.copied);
    expect(writeText).toHaveBeenCalledWith(exportThemeCode(PRESETS[0]!));

    // Second click fails -> shows fixed message without err.message and a read-only input with the code
    fireEvent.click(copyBtn);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toContain('secret-clip-err');
    const fallbackInput = screen.getByDisplayValue(exportThemeCode(PRESETS[0]!)) as HTMLInputElement;
    expect(fallbackInput.readOnly).toBe(true);
  });
});
