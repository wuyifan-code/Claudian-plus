import { t } from '../../../i18n/i18n';
import { InterruptButton, SendButton } from './toolbar/ActionButtons';
import { ContextUsageMeter } from './toolbar/ContextUsageMeter';
import { ExternalContextSelector } from './toolbar/ExternalContextSelector';
import { McpServerSelector } from './toolbar/McpServerSelector';
import { ModelSelector } from './toolbar/ModelSelector';
import { ModeSelector } from './toolbar/ModeSelector';
import { PermissionToggle } from './toolbar/PermissionToggle';
import { ServiceTierToggle } from './toolbar/ServiceTierToggle';
import { SessionConfigPopover } from './toolbar/SessionConfigPopover';
import { ThinkingBudgetSelector } from './toolbar/ThinkingBudgetSelector';
import { resolveContextLimitBag, type ToolbarCallbacks } from './toolbar/types';

export { InterruptButton, SendButton } from './toolbar/ActionButtons';
export {
  CONTEXT_CAPACITY_OPTIONS,
  ContextUsageMeter,
  type ContextUsageMeterCallbacks,
} from './toolbar/ContextUsageMeter';
export { type AddExternalContextResult, ExternalContextSelector } from './toolbar/ExternalContextSelector';
export { McpServerSelector } from './toolbar/McpServerSelector';
export { ModelSelector } from './toolbar/ModelSelector';
export { ModeSelector } from './toolbar/ModeSelector';
export { PermissionToggle } from './toolbar/PermissionToggle';
export { ServiceTierToggle } from './toolbar/ServiceTierToggle';
export { SessionConfigPopover } from './toolbar/SessionConfigPopover';
export { ThinkingBudgetSelector } from './toolbar/ThinkingBudgetSelector';
export type { ToolbarCallbacks, ToolbarSettings } from './toolbar/types';

export function createInputToolbar(
  parentEl: HTMLElement,
  callbacks: ToolbarCallbacks
): {
  modelSelector: ModelSelector;
  modeSelector: ModeSelector;
  thinkingBudgetSelector: ThinkingBudgetSelector;
  contextUsageMeter: ContextUsageMeter | null;
  externalContextSelector: ExternalContextSelector;
  mcpServerSelector: McpServerSelector;
  permissionToggle: PermissionToggle;
  serviceTierToggle: ServiceTierToggle;
  sessionConfigPopover: SessionConfigPopover;
  sendButton: SendButton;
  interruptButton: InterruptButton;
} {
  // Primary toolbar row keeps high-frequency controls visible:
  // ModelSelector + ThinkingBudgetSelector + ContextUsageMeter + SessionConfigPopover
  // + PermissionToggle + Send/Interrupt.
  const modelSelector = new ModelSelector(parentEl, callbacks);
  const thinkingBudgetSelector = new ThinkingBudgetSelector(parentEl, callbacks);
  const contextUsageMeter = new ContextUsageMeter(parentEl, callbacks.onContextWindowChange
    ? {
      getContextWindow: () => {
        const settings = callbacks.getSettings();
        const uiConfig = callbacks.getUIConfig();
        return uiConfig.getContextWindowSize(
          settings.model,
          resolveContextLimitBag(settings.customContextLimits),
          settings,
        );
      },
      onContextWindowChange: callbacks.onContextWindowChange,
      hasOverride: () => {
        const settings = callbacks.getSettings();
        const uiConfig = callbacks.getUIConfig();
        const limits = resolveContextLimitBag(settings.customContextLimits);
        if (!limits) {
          return false;
        }
        return uiConfig.hasContextWindowOverride
          ? uiConfig.hasContextWindowOverride(settings.model, limits)
          : typeof limits[settings.model] === 'number';
      },
    }
    : undefined);

  const sessionConfigPopover = new SessionConfigPopover(parentEl);

  const modeRow = sessionConfigPopover.createRow(t('chat.toolbar.mode'));
  const modeSelector = new ModeSelector(modeRow.controlEl, callbacks);

  const serviceTierRow = sessionConfigPopover.createRow(t('chat.toolbar.serviceTier'));
  const serviceTierToggle = new ServiceTierToggle(serviceTierRow.controlEl, callbacks);

  const externalDirsRow = sessionConfigPopover.createRow(t('chat.toolbar.externalDirs'));
  const externalContextSelector = new ExternalContextSelector(externalDirsRow.controlEl, callbacks);

  const mcpRow = sessionConfigPopover.createRow(t('chat.toolbar.mcpServers'));
  const mcpServerSelector = new McpServerSelector(mcpRow.controlEl);

  const permissionToggle = new PermissionToggle(parentEl, callbacks);
  const sendButton = new SendButton(parentEl, callbacks);
  const interruptButton = new InterruptButton(parentEl, callbacks);

  modelSelector.onOpen(() => {
    thinkingBudgetSelector.close();
    sessionConfigPopover.close();
  });
  sessionConfigPopover.onOpen(() => {
    modelSelector.close();
    thinkingBudgetSelector.close();
  });
  thinkingBudgetSelector.onOpen(() => {
    modelSelector.close();
    sessionConfigPopover.close();
  });

  sessionConfigPopover.syncRowVisibility();

  return {
    modelSelector,
    modeSelector,
    thinkingBudgetSelector,
    serviceTierToggle,
    contextUsageMeter,
    externalContextSelector,
    mcpServerSelector,
    permissionToggle,
    sessionConfigPopover,
    sendButton,
    interruptButton,
  };
}
