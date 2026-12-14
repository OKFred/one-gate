export class RequestQueueManager {
  private readonly queue = new Map<string, AbortController>();
  private requestIdCounter = 0;

  addRequest(controller: AbortController): string {
    const id = 'req_' + ++this.requestIdCounter + '_' + Date.now();
    this.queue.set(id, controller);
    return id;
  }

  removeRequest(id: string): void {
    this.queue.delete(id);
  }

  abortRequest(id: string): void {
    this.queue.get(id)?.abort();
    this.queue.delete(id);
  }

  abortAllRequests(exceptId?: string): void {
    for (const id of this.queue.keys()) {
      if (id !== exceptId) this.abortRequest(id);
    }
  }

  getQueueSize(): number {
    return this.queue.size;
  }
}
