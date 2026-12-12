export class DeadlineExceeded extends Error {
  constructor() {
    super("Se agotó el tiempo de espera.");
    this.name = "DeadlineExceeded";
  }
}

export function withDeadline<T>(task: Promise<T>, milliseconds: number, onLateValue?: (value: T) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(new DeadlineExceeded());
    }, milliseconds);
    task.then(value => {
      if (expired) {
        onLateValue?.(value);
        return;
      }
      clearTimeout(timer);
      resolve(value);
    }, error => {
      clearTimeout(timer);
      if (!expired) reject(error);
    });
  });
}
