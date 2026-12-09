const queue = [];
const workers = 2;
let running = 0;

function drain() {
  while (running < workers && queue.length) {
    const task = queue.shift();
    running++;
    void Promise.resolve().then(task).catch(error => {
      console.warn("[descargas]", error.message);
    }).finally(() => {
      running--;
      drain();
    });
  }
}

export function enqueueDownload(task) {
  queue.push(task);
  drain();
}
