import { clipboard, Clipboard } from "electron";
import type { Logger } from "../RemoteLogger";

const POLL_DELAY = 48;
const POLL_LIMIT = 500;

// PoE must read clipboard within this timeframe,
// after that we restore clipboard.
// If game lagged for some reason, it will read
// wrong content (= restored clipboard, potentially containing password).
const RESTORE_AFTER = 120;

export class HostClipboard {
  private pollPromise?: Promise<string>;
  private elapsed = 0;
  private shouldRestore = false;

  private isRestored = true;

  get isPolling() {
    return this.pollPromise != null;
  }

  constructor(private logger: Logger) {}

  updateOptions(restoreClipboard: boolean) {
    this.shouldRestore = restoreClipboard;
  }

  async readItemText(): Promise<string> {
    this.elapsed = 0;
    if (this.pollPromise) {
      return await this.pollPromise;
    }

    const originalText = clipboard.readText();
    const restoreText = isPoeItem(originalText) ? "" : originalText;

    // NOTE: We intentionally do NOT clear the clipboard here.
    // On XWayland, clipboard.writeText("") claims ownership, and the
    // async X11→Wayland proxy can leave our claim "stuck" — preventing
    // the game from claiming it back with the new item. Instead, we
    // track the original text and only accept a PoE item that differs
    // from it (or has been stable long enough for same-item re-checks).

    this.pollPromise = new Promise((resolve, reject) => {
      const poll = () => {
        const textAfter = clipboard.readText();

        if (isPoeItem(textAfter)) {
          // Accept immediately if the item is different from what we
          // started with. For same-item re-checks, wait briefly so the
          // game has time to re-copy and we don't misread stale cache.
          if (textAfter !== originalText || this.elapsed >= 144) {
            if (this.shouldRestore) {
              clipboard.writeText(restoreText);
            }
            this.pollPromise = undefined;
            resolve(textAfter);
          } else {
            this.elapsed += POLL_DELAY;
            if (this.elapsed < POLL_LIMIT) {
              setTimeout(poll, POLL_DELAY);
            } else {
              if (this.shouldRestore) {
                clipboard.writeText(restoreText);
              }
              this.pollPromise = undefined;
              this.logger.write("warn [ClipboardPoller] No item text found.");
              reject(new Error("Reading clipboard timed out"));
            }
          }
        } else {
          this.elapsed += POLL_DELAY;
          if (this.elapsed < POLL_LIMIT) {
            setTimeout(poll, POLL_DELAY);
          } else {
            if (this.shouldRestore) {
              clipboard.writeText(restoreText);
            }
            this.pollPromise = undefined;
            this.logger.write("warn [ClipboardPoller] No item text found.");
            reject(new Error("Reading clipboard timed out"));
          }
        }
      };
      setTimeout(poll, POLL_DELAY);
    });

    return await this.pollPromise;
  }

  // when `shouldRestore` is false, this function continues
  // to work as a throttler for callback
  restoreShortly(cb: (clipboard: Clipboard) => void) {
    // Not only do we not overwrite the clipboard, but we don't exec callback.
    // This throttling helps against disconnects from "Too many actions".
    if (!this.isRestored) {
      return;
    }

    this.isRestored = false;
    const saved = clipboard.readText();
    cb(clipboard);
    setTimeout(() => {
      if (this.shouldRestore) {
        clipboard.writeText(saved);
      }
      this.isRestored = true;
    }, RESTORE_AFTER);
  }
}

function isPoeItem(text: string) {
  return LANGUAGE_DETECTOR.find(({ firstLine }) => text.startsWith(firstLine));
}

const LANGUAGE_DETECTOR = [
  {
    lang: "en",
    firstLine: "Item Class: ",
  },
  {
    lang: "ru",
    firstLine: "Класс предмета: ",
  },
  {
    lang: "fr",
    firstLine: "Classe d'objet: ",
  },
  {
    lang: "de",
    firstLine: "Gegenstandsklasse: ",
  },
  {
    lang: "pt",
    firstLine: "Classe do Item: ",
  },
  {
    lang: "es",
    firstLine: "Clase de objeto: ",
  },
  {
    lang: "th",
    firstLine: "ชนิดไอเทม: ",
  },
  {
    lang: "ko",
    firstLine: "아이템 종류: ",
  },
  {
    lang: "cmn-Hant",
    firstLine: "物品種類: ",
  },
  {
    lang: "cmn-Hans",
    firstLine: "物品类别: ",
  },
  {
    lang: "ja",
    firstLine: "アイテムクラス: ",
  },
];
