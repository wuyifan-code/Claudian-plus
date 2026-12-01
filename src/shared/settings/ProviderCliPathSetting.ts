import { Setting } from 'obsidian';

import { t } from '../../i18n/i18n';
import {
  type CliPathError,
  createDebouncedAsyncRunner,
  detectCliPath,
  resolveCliPathInput,
} from './cliPathResolver';

export interface RenderProviderCliPathSettingOptions {
  container: HTMLElement;
  name: string;
  desc: string;
  binaryName: string;
  placeholder: string;
  currentValue: string;
  inputClass?: string;
  getEnvPath: () => string | undefined;
  /** Called with the validated absolute path (or empty string when cleared). */
  onPersistPath: (resolvedPath: string) => Promise<void>;
}

/** Formats a CLI path validation error using localized dictionary strings. */
export function formatCliPathError(error: CliPathError): string {
  return error === 'not-a-file'
    ? t('settings.cliPath.validation.isDirectory')
    : t('settings.cliPath.validation.notExist');
}

/** Resolves and validates a CLI path input string, returning a localized error or null. */
export async function validateCliPath(
  value: string,
  binaryName: string,
  envPath?: string,
): Promise<string | null> {
  const resolution = await resolveCliPathInput(value, binaryName, envPath);
  return resolution.error ? formatCliPathError(resolution.error) : null;
}

/**
 * Renders a provider CLI path setting with debounced async validation,
 * stale-generation cancellation, blur flush, inline error feedback, and an
 * auto-detect button.
 */
export function renderProviderCliPathSetting(
  options: RenderProviderCliPathSettingOptions,
): void {
  const {
    container,
    name,
    desc,
    binaryName,
    placeholder,
    currentValue,
    inputClass,
    getEnvPath,
    onPersistPath,
  } = options;

  const cliPathSetting = new Setting(container)
    .setName(name)
    .setDesc(desc);

  const validationEl = container.createDiv({
    cls: 'claudian-plus-cli-path-validation claudian-plus-setting-validation claudian-plus-setting-validation-error claudian-plus-hidden',
  });
  let cliPathInputEl: HTMLInputElement | null = null;

  const applyValidation = (error: string | null, inputEl?: HTMLInputElement): boolean => {
    if (error) {
      validationEl.setText(error);
      validationEl.toggleClass('claudian-plus-hidden', false);
      inputEl?.toggleClass('claudian-plus-input-error', true);
      return false;
    }

    validationEl.toggleClass('claudian-plus-hidden', true);
    inputEl?.toggleClass('claudian-plus-input-error', false);
    return true;
  };

  const persistCliPath = async (value: string, generation?: number): Promise<void> => {
    const resolution = await resolveCliPathInput(value, binaryName, getEnvPath());
    if (generation !== undefined && !cliPathRunner.isLatest(generation)) {
      return;
    }

    const error = resolution.error ? formatCliPathError(resolution.error) : null;
    if (!applyValidation(error, cliPathInputEl ?? undefined)) {
      return;
    }

    await onPersistPath(resolution.path ?? '');
  };

  const cliPathRunner = createDebouncedAsyncRunner<string>(async (value, generation) => {
    await persistCliPath(value, generation);
  });

  const validateInitial = async (value: string, inputEl: HTMLInputElement): Promise<void> => {
    const generation = cliPathRunner.nextGeneration();
    const error = await validateCliPath(value, binaryName, getEnvPath());
    if (!cliPathRunner.isLatest(generation)) {
      return;
    }
    applyValidation(error, inputEl);
  };

  cliPathSetting.addText((text) => {
    text
      .setPlaceholder(placeholder)
      .setValue(currentValue)
      .onChange((value) => {
        cliPathRunner.schedule(value);
      });
    if (inputClass) {
      text.inputEl.addClass(inputClass);
    }
    cliPathInputEl = text.inputEl;
    text.inputEl.addEventListener?.('blur', () => {
      void cliPathRunner.flush(text.inputEl.value);
    });
    void validateInitial(currentValue, text.inputEl);
  });

  cliPathSetting.addButton((button) => button
    .setButtonText(t('settings.cliPath.autoDetect'))
    .onClick(async () => {
      const generation = cliPathRunner.nextGeneration();
      const detected = await detectCliPath(binaryName, getEnvPath());
      if (!cliPathRunner.isLatest(generation)) {
        return;
      }
      if (!detected) {
        validationEl.setText(t('settings.cliPath.notOnPath'));
        validationEl.toggleClass('claudian-plus-hidden', false);
        return;
      }
      if (cliPathInputEl) {
        cliPathInputEl.value = detected;
      }
      await cliPathRunner.flush(detected);
    }));
}
