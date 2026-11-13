/**
 * Limite le nombre de tâches lourdes exécutées en même temps (génération de
 * PDF : décodage d'images, pdfkit). Les suivantes attendent leur tour au lieu
 * de s'additionner en mémoire dans un pod au plafond fixe.
 */
export class Limiter {
  private active = 0;
  private readonly queue: (() => void)[] = [];

  constructor(private readonly max: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((resolve) => this.queue.push(resolve));
    this.active += 1;
    try {
      return await task();
    } finally {
      this.active -= 1;
      this.queue.shift()?.();
    }
  }
}
