export interface TelegramWebApp {
  ready: () => void;
  expand: () => void;
  sendData: (data: string) => void;
  platform?: string;
  initDataUnsafe?: {
    user?: {
      id?: number;
      first_name?: string;
      username?: string;
    };
  };
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebApp;
    };
  }
}

export function initTelegram(): TelegramWebApp | null {
  const webApp = window.Telegram?.WebApp ?? null;
  if (!webApp) return null;

  webApp.ready();
  webApp.expand();

  return webApp;
}

export function submitTelegramScore(score: number, calories: number, reason: string): void {
  const webApp = window.Telegram?.WebApp;
  if (!webApp) return;

  webApp.sendData(
    JSON.stringify({
      type: "calorie-runner-score",
      score,
      calories,
      reason,
      version: "0.5.1"
    })
  );
}
