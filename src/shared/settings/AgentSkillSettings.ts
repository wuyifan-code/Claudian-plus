import { type App, Modal, Notice, Setting } from 'obsidian';

import type { AgentSkillDocument, AgentSkillInput } from '../../core/skills/AgentSkill';
import {
  AgentSkillCollisionError,
  AgentSkillRepositoryError,
  AgentSkillRevisionConflictError,
} from '../../core/skills/AgentSkillRepository';
import {
  AgentSkillValidationError,
  validateAgentSkillInput,
} from '../../core/skills/validateAgentSkill';
import type { AgentSkillMutationResult } from '../../features/settings/AgentSkillManagementCoordinator';
import { t } from '../../i18n/i18n';

type AgentSkillSaveHandler = (
  input: AgentSkillInput,
) => Promise<AgentSkillMutationResult<AgentSkillDocument>>;

function errorMessage(error: unknown): string {
  if (error instanceof AgentSkillRepositoryError) {
    return error.message;
  }
  return 'Unexpected storage error';
}

function showSaveError(error: unknown, skillName: string): void {
  if (error instanceof AgentSkillRevisionConflictError) {
    new Notice(t('settings.agentSkills.staleConflict'));
    return;
  }
  if (error instanceof AgentSkillValidationError) {
    new Notice(t('settings.agentSkills.validationFailed', { message: error.message }));
    return;
  }
  if (error instanceof AgentSkillCollisionError) {
    new Notice(t('settings.agentSkills.collisionFailed', { name: skillName }));
    return;
  }
  new Notice(t('settings.agentSkills.saveFailed', { message: errorMessage(error) }));
}

export class AgentSkillModal extends Modal {
  private nameInput!: HTMLInputElement;
  private descriptionInput!: HTMLInputElement;
  private instructionsArea!: HTMLTextAreaElement;
  private triggerSave!: () => Promise<void>;

  constructor(
    app: App,
    private readonly existing: AgentSkillDocument | null,
    private readonly onSave: AgentSkillSaveHandler,
  ) {
    super(app);
  }

  onOpen(): void {
    this.setTitle(t(this.existing
      ? 'settings.agentSkills.modal.titleEdit'
      : 'settings.agentSkills.modal.titleAdd'));
    this.modalEl.addClass('claudian-plus-agent-skill-modal');

    new Setting(this.contentEl)
      .setName(t('settings.agentSkills.modal.name'))
      .setDesc(t('settings.agentSkills.modal.nameDesc'))
      .addText(text => {
        this.nameInput = text.inputEl;
        text
          .setValue(this.existing?.name ?? '')
          .setPlaceholder(t('settings.agentSkills.modal.namePlaceholder'));
      });

    new Setting(this.contentEl)
      .setName(t('settings.agentSkills.modal.description'))
      .setDesc(t('settings.agentSkills.modal.descriptionDesc'))
      .addText(text => {
        this.descriptionInput = text.inputEl;
        text
          .setValue(this.existing?.description ?? '')
          .setPlaceholder(t('settings.agentSkills.modal.descriptionPlaceholder'));
      });

    new Setting(this.contentEl)
      .setName(t('settings.agentSkills.modal.instructions'))
      .setDesc(t('settings.agentSkills.modal.instructionsDesc'));

    this.instructionsArea = this.contentEl.createEl('textarea', {
      cls: 'claudian-plus-agent-skill-instructions',
      attr: {
        rows: '12',
        placeholder: t('settings.agentSkills.modal.instructionsPlaceholder'),
      },
    });
    this.instructionsArea.value = this.existing?.instructions ?? '';

    this.triggerSave = async (): Promise<void> => {
      const input: AgentSkillInput = {
        name: this.nameInput.value.trim(),
        description: this.descriptionInput.value.trim(),
        instructions: this.instructionsArea.value,
      };
      try {
        validateAgentSkillInput(input);
        const result = await this.onSave(input);
        if (result.refreshFailed) {
          new Notice(t('settings.agentSkills.savedRefreshFailed'));
        } else {
          new Notice(t(this.existing
            ? 'settings.agentSkills.updated'
            : 'settings.agentSkills.created', { name: result.value.name }));
        }
        this.close();
      } catch (error) {
        showSaveError(error, input.name);
      }
    };

    const actions = this.contentEl.createDiv({ cls: 'claudian-plus-agent-skill-modal-actions' });
    const cancelButton = actions.createEl('button', {
      text: t('common.cancel'),
      cls: 'claudian-plus-cancel-btn',
    });
    cancelButton.addEventListener('click', () => this.close());
    const saveButton = actions.createEl('button', {
      text: t('common.save'),
      cls: 'claudian-plus-save-btn',
    });
    saveButton.addEventListener('click', () => {
      void this.triggerSave();
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class AgentSkillDeleteModal extends Modal {
  private triggerDelete!: () => Promise<void>;

  constructor(
    app: App,
    private readonly skill: AgentSkillDocument,
    private readonly onDelete: () => Promise<AgentSkillMutationResult<void>>,
  ) {
    super(app);
  }

  onOpen(): void {
    this.setTitle(t('settings.agentSkills.delete.title'));
    this.contentEl.createEl('p', {
      text: t('settings.agentSkills.delete.description'),
      cls: 'claudian-plus-agent-skill-delete-description',
    });
    this.contentEl.createEl('code', { text: this.skill.directoryPath });

    this.triggerDelete = async (): Promise<void> => {
      try {
        const result = await this.onDelete();
        if (result.refreshFailed) {
          new Notice(t('settings.agentSkills.savedRefreshFailed'));
        } else {
          new Notice(t('settings.agentSkills.deleted', { name: this.skill.name }));
        }
        this.close();
      } catch (error) {
        if (error instanceof AgentSkillRevisionConflictError) {
          new Notice(t('settings.agentSkills.staleConflict'));
          return;
        }
        new Notice(t('settings.agentSkills.deleteFailed', { message: errorMessage(error) }));
      }
    };

    const actions = this.contentEl.createDiv({ cls: 'claudian-plus-agent-skill-modal-actions' });
    const cancelButton = actions.createEl('button', {
      text: t('common.cancel'),
      cls: 'claudian-plus-cancel-btn',
    });
    cancelButton.addEventListener('click', () => this.close());
    const deleteButton = actions.createEl('button', {
      text: t('settings.agentSkills.delete.confirm'),
      cls: 'mod-warning',
    });
    deleteButton.addEventListener('click', () => {
      void this.triggerDelete();
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
