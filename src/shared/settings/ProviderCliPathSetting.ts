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
  /** Optional provider-specific normalizer for user-entered paths (e.g., Claude entrypoint or DSH Desktop root). */
  resolveCustomPath?: (normalizedInput: string) => Promise<string | null> | string | null;
  /** Optional provider-specific auto-detector (defaults to PATH lookup via `detectCliPath`). */
  detectCli?: () => Promise<string | null> | string | null;
  /**
   * Optional custom validation override (e.g., WSL mode where host file stat
   * does not apply). Return `undefined` to fall through to default resolution,
   * `null` to accept the trimmed input as-is, or an error string to reject it.
   */
  validateOverride?: (value: string) => Promise<string | null | undefined> | string | null | undefined;
  /** When true, skips the Auto-detect button (e.g. WSL mode). */
  hideAutoDetect?: boolean;
  /** Called with the validated absolute path (or empty string when cleared). */
  onPersistPath: (resolvedPath: string) => Promise<void>;
  /** Called after a path change or auto-detect completes so enclosing status UI can refresh. */
  onAfterChange?: () => void;
}

export interface ProviderCliPathSettingHandle {
  setting: Setting;
  inputEl: HTMLInputElement | null;
  setDescription: (desc: string) => void;
  setPlaceholder: (placeholder: string) => void;
  setValue: (value: string) => void;
  getValue: () => string;
  revalidate: () => Promise<void>;
  flush: () => Promise<void>;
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
  resolveCustomPath?: (normalizedInput: string) => Promise<string | null> | string | null,
): Promise<string | null> {
  const resolution = resolveCustomPath
    ? await resolveCliPathInput(value, binaryName, envPath, { resolveCustomPath })
    : await resolveCliPathInput(value, binaryName, envPath);
  return resolution.error ? formatCliPathError(resolution.error) : null;
}

/**
 * Renders a provider CLI path setting with debounced async validation,
 * stale-generation cancellation, Enter/blur flush, Windows quote & shim
 * normalization, inline error feedback, and an auto-detect button.
 */
export function renderProviderCliPathSetting(
  options: RenderProviderCliPathSettingOptions,
): ProviderCliPathSettingHandle {
  const {
    container,
    name,
    desc,
    binaryName,
    placeholder,
    currentValue,
    inputClass,
    getEnvPath,
    resolveCustomPath,
    detectCli,
    validateOverride,
    hideAutoDetect,
    onPersistPath,
    onAfterChange,
  } = options;

  const cliPathSetting = new Setting(container)
    .setName(name)
    .setDesc(desc);

  const validationEl = typeof container.createDiv === 'function'
    ? container.createDiv({
        cls: 'claudian-plus-cli-path-validation claudian-plus-setting-validation claudian-plus-setting-validation-error claudian-plus-hidden',
      })
    : null;
  let cliPathInputEl: HTMLInputElement | null = null;
  let lastRawValue = currentValue;

  const applyValidation = (error: string | null, inputEl?: HTMLInputElement): boolean => {
    if (error) {
      validationEl?.setText(error);
      validationEl?.toggleClass('claudian-plus-hidden', false);
      inputEl?.toggleClass('claudian-plus-input-error', true);
      return false;
    }

    validationEl?.toggleClass('claudian-plus-hidden', true);
    inputEl?.toggleClass('claudian-plus-input-error', false);
    return true;
  };

  const resolveInput = async (value: string): Promise<{ path: string | null; error: string | null }> => {
    if (validateOverride) {
      const overrideResult = await validateOverride(value);
      if (overrideResult !== undefined) {
        if (overrideResult) {
          return { path: null, error: overrideResult };
        }
        const trimmed = value.trim();
        return { path: trimmed || null, error: null };
      }
    }

    const resolution = (resolveCustomPath || detectCli)
      ? await resolveCliPathInput(value, binaryName, getEnvPath(), {
          resolveCustomPath,
          detectBinary: detectCli,
        })
      : await resolveCliPathInput(value, binaryName, getEnvPath());
    return {
      path: resolution.path,
      error: resolution.error ? formatCliPathError(resolution.error) : null,
    };
  };

  const persistCliPath = async (value: string, generation?: number): Promise<void> => {
    const resolved = await resolveInput(value);
    if (generation !== undefined && !cliPathRunner.isLatest(generation)) {
      return;
    }

    if (!applyValidation(resolved.error, cliPathInputEl ?? undefined)) {
      return;
    }

    const nextPath = resolved.path ?? '';
    // Snap quoted / shim / bare-command inputs to the canonical resolved file path.
    if (cliPathInputEl && nextPath && cliPathInputEl.value.trim() !== nextPath) {
      cliPathInputEl.value = nextPath;
      lastRawValue = nextPath;
    }

    await onPersistPath(nextPath);
    if (generation !== undefined && !cliPathRunner.isLatest(generation)) {
      return;
    }
    onAfterChange?.();
  };

  const cliPathRunner = createDebouncedAsyncRunner<string>(async (value, generation) => {
    await persistCliPath(value, generation);
  });

  const validateInitial = async (value: string, inputEl?: HTMLInputElement): Promise<void> => {
    const generation = cliPathRunner.nextGeneration();
    const resolved = await resolveInput(value);
    if (!cliPathRunner.isLatest(generation)) {
      return;
    }
    applyValidation(resolved.error, inputEl);
  };

  cliPathSetting.addText((text) => {
    text
      .setPlaceholder(placeholder)
      .setValue(currentValue)
      .onChange((value) => {
        lastRawValue = value;
        cliPathRunner.schedule(value);
      });
    if (inputClass) {
      text.inputEl?.addClass?.(inputClass);
    }
    cliPathInputEl = text.inputEl ?? null;
    text.inputEl?.addEventListener?.('blur', () => {
      void cliPathRunner.flush(lastRawValue);
    });
    text.inputEl?.addEventListener?.('keydown', (event: KeyboardEvent) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        void cliPathRunner.flush(lastRawValue);
      }
    });
    void validateInitial(currentValue, text.inputEl);
  });

  if (!hideAutoDetect && typeof cliPathSetting.addButton === 'function') {
    cliPathSetting.addButton((button) => button
      .setButtonText(t('settings.cliPath.autoDetect'))
      .onClick(async () => {
        const generation = cliPathRunner.nextGeneration();
        const detected = detectCli
          ? await detectCli()
          : await detectCliPath(binaryName, getEnvPath());
        if (!cliPathRunner.isLatest(generation)) {
          return;
        }
        if (!detected) {
          validationEl?.setText(t('settings.cliPath.notOnPath'));
          validationEl?.toggleClass('claudian-plus-hidden', false);
          return;
        }
        if (cliPathInputEl) {
          cliPathInputEl.value = detected;
        }
        lastRawValue = detected;
        await cliPathRunner.flush(detected);
      }));
  }

  return {
    setting: cliPathSetting,
    inputEl: cliPathInputEl,
    setDescription: (nextDesc: string) => {
      cliPathSetting.setDesc(nextDesc);
    },
    setPlaceholder: (nextPlaceholder: string) => {
      if (cliPathInputEl) {
        cliPathInputEl.placeholder = nextPlaceholder;
      }
    },
    setValue: (nextValue: string) => {
      lastRawValue = nextValue;
      if (cliPathInputEl) {
        cliPathInputEl.value = nextValue;
      }
    },
    getValue: () => cliPathInputEl?.value ?? lastRawValue,
    revalidate: async () => {
      await validateInitial(cliPathInputEl?.value ?? lastRawValue, cliPathInputEl ?? undefined);
    },
    flush: async () => {
      await cliPathRunner.flush(cliPathInputEl?.value ?? lastRawValue);
    },
  };
}
