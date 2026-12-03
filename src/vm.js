// Boots the Linux guest in this tab and puts the gcc engine on it. Loaded only when the page wants the real
// compiler, so the editor shows before the megabytes arrive.
import { IMAGE, CPP_IMAGE, CPP_PREFETCH, UNKERNEL, KERNEL, VERSIONS } from "./build.js";
import { GccEngine } from "./engine-gcc.js";

/** Resolves to a ready GccEngine. Rejects with an Error whose message says in plain words why not.
 *  cpus: CPU cores for the guest; more than the computer has are not given. cpp: with the C++ disk. */
export async function startGcc(on, onStage = () => {}, cpus = 1, cpp = false) {
  onStage("Loading");
  const { createKernel, checkSupport } = await import(new URL(UNKERNEL, import.meta.url).href);
  const support = await checkSupport();
  if (!support.ok) {
    const e = new Error("this browser lacks a WebAssembly feature the compiler needs (JSPI). A current Chrome, Edge, Firefox or Safari has it");
    e.unsupported = true;
    throw e;
  }
  onStage("Starting Linux");
  // In a worker, so a long compile or a busy program never freezes the page. No network: the guest needs none,
  // and the site runs no proxy. 512 MiB is plenty for gcc and gdb on small programs; phones may only give less.
  const at = (path) => new URL(path, import.meta.url).href;
  cpus = Math.max(1, Math.min(cpus, navigator.hardwareConcurrency || 1));
  const vm = await createKernel({ worker: true, kernel: at(KERNEL), distro: at(IMAGE), ...(cpp ? { memoryMiB: 768, disks: [{ kind: "http", url: at(CPP_IMAGE), readOnly: true, prefetch: CPP_PREFETCH }] } : { memoryMiB: 512 }), memoryFallbackMiB: cpp ? [512, 384] : [384, 256], cpus });
  onStage("Loading the compiler");
  const engine = new GccEngine(vm, on, { cpp });
  engine.cpus = cpus;
  engine.version = VERSIONS;      // read from the image's package list at build time: asking gdb would load all of it now
  await engine.ready;
  // the kernel ending under us (a crash of the guest, the tab running out of memory) ends every session
  vm.exited.then((end) => on.lost?.(end && end.reason ? String(end.reason) : "the Linux in this tab ended"), () => on.lost?.("the Linux in this tab ended"));
  return engine;
}
