import { createBlobEngine } from '@/shared/blob/BlobEngine';

import { t } from '../../../i18n/i18n';

export interface BlobWelcomeViewDeps {
  vaultName?: string;
  followPointer?: boolean;
}

export class BlobWelcomeView {
  private container: HTMLElement | null = null;
  private blobHost: HTMLElement | null = null;
  private engine: ReturnType<typeof createBlobEngine> | null = null;
  private onboardingIntervalId: number | null = null;
  private paused = false;

  constructor(private readonly deps: BlobWelcomeViewDeps) {}

  mount(container: HTMLElement): void {
    this.container = container;
    container.empty();
    container.addClass('claudian-plus-welcome');
    container.addClass('claudian-plus-blob-welcome');

    // Blob - followPointer only for welcome large, gated by settings
    this.blobHost = container.createDiv({ cls: 'claudian-plus-welcome__blob' });
    this.engine = createBlobEngine(this.blobHost, {
      size: 'large',
      initialState: 'idle',
      followPointer: this.deps.followPointer ?? true,
    });

    // Greeting
    const hour = new Date().getHours();
    const greetingKey = hour < 12
      ? 'chat.welcome.morning'
      : hour < 18
        ? 'chat.welcome.afternoon'
        : 'chat.welcome.evening';
    const vault = this.deps.vaultName ?? 'vault';
    const greeting = container.createDiv({ cls: 'claudian-plus-welcome__greeting' });
    greeting.setText(t(greetingKey, { vault }));
    container.createDiv({ cls: 'claudian-plus-welcome-hint', text: t('chat.welcomeHint') });


  }

  playOnboarding(): void {
    if (!this.engine) return;
    // Gentle 2-beat greeting that settles calmly into idle.
    const sequence: Array<'listening' | 'celebrate' | 'idle'> = ['listening', 'celebrate', 'idle'];
    this.clearOnboardingInterval();
    let step = 0;
    this.onboardingIntervalId = window.setInterval(() => {
      if (this.paused || !this.engine) return;
      const nextState = sequence[step] ?? 'idle';
      this.engine.setState(nextState);
      step += 1;
      if (step >= sequence.length) {
        this.clearOnboardingInterval();
      }
    }, 1200);
  }

  pause(): void {
    this.paused = true;
    this.engine?.pause();
  }

  resume(): void {
    this.paused = false;
    this.engine?.resume();
  }

  private clearOnboardingInterval(): void {
    if (this.onboardingIntervalId !== null) {
      window.clearInterval(this.onboardingIntervalId);
      this.onboardingIntervalId = null;
    }
  }

  unmount(): void {
    this.clearOnboardingInterval();
    this.paused = false;
    this.engine?.destroy();
    this.engine = null;
    this.blobHost = null;
    if (this.container) {
      this.container.empty();
      this.container.removeClass('claudian-plus-welcome');
      this.container.removeClass('claudian-plus-blob-welcome');
    }
    this.container = null;
  }
}
