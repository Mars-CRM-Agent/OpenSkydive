// Start menu lookup for `name` (Windows); retries once if an elevated updater settles first.
export async function startMenu(executor, op, args, name, timeoutMs, err, signal) {
  executor.found.delete(name);
  const id = await executor.findApp(name);
  signal?.throwIfAborted();
  if (!id) throw err;
  const image = /\.exe$/i.test(id) ? id.split(/[\\/]/).pop() : id;
  executor.found.set(name, image);
  executor.log(`native: ${name} is ${id} (Start menu)`);
  try {
    return await executor.client.call(op, { ...args, app: id }, { timeoutMs: Math.max(timeoutMs, 20000), ...(signal && { signal }) });
  } catch (e) {
    if (image === id || !/permission: elevated|started but showed no window/.test(e.message)) throw e;
    await new Promise((ok) => setTimeout(ok, executor.settleMs ?? 3000));
    signal?.throwIfAborted();
    return executor.client.call(op, { ...args, app: image }, { timeoutMs, ...(signal && { signal }) });
  }
}
