/**
 * The room chat. Plain DOM: a log that fades out on its own and an input that
 * only exists while you are writing.
 */

export class ChatPanel {
  readonly form: HTMLFormElement;
  readonly input: HTMLInputElement;
  private log: HTMLElement;
  private hint: HTMLElement;
  private open = false;
  private timers: number[] = [];

  onSend: ((text: string) => void) | null = null;

  constructor() {
    this.form = document.getElementById("chatForm") as HTMLFormElement;
    this.input = document.getElementById("chatInput") as HTMLInputElement;
    this.log = document.getElementById("chatLog") as HTMLElement;
    this.hint = document.getElementById("chatHint") as HTMLElement;

    this.form.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = this.input.value.trim();
      this.input.value = "";
      this.close();
      if (text) this.onSend?.(text);
    });
    this.input.addEventListener("blur", () => this.close());
  }

  get isOpen() {
    return this.open;
  }

  show() {
    if (this.open) return;
    this.open = true;
    this.form.classList.remove("hidden");
    this.hint.classList.add("hidden");
    this.input.focus();
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.input.value = "";
    this.input.blur();
    this.form.classList.add("hidden");
  }

  /** Show the "Enter to talk" hint only when there is a room to talk in. */
  setAvailable(available: boolean) {
    if (!available) this.close();
    this.hint.classList.toggle("hidden", !available || this.open);
  }

  message(name: string, text: string) {
    const li = document.createElement("li");
    const who = document.createElement("b");
    who.textContent = name;
    const body = document.createElement("span");
    body.textContent = text;
    li.append(who, body);
    this.log.appendChild(li);
    while (this.log.children.length > 7) this.log.firstElementChild?.remove();
    this.timers.push(window.setTimeout(() => li.remove(), 16000));
    if (this.timers.length > 40) {
      const old = this.timers.shift();
      if (old) window.clearTimeout(old);
    }
  }

  clear() {
    this.close();
    this.log.innerHTML = "";
    for (const timer of this.timers) window.clearTimeout(timer);
    this.timers = [];
  }
}
