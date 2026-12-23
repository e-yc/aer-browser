// The hole a video leaves in its page and the corner it is lifted by
// (src/sites/hole.ts), from the host's side. They go inside the video element,
// where no script can look but DevTools can: so the page's program says which
// video it wants the inside of, and is given it here.
import type { Paper } from "../sites/hole";

type Page = { target: string; session: string; url: string };
type Around = {
  cdp: (method: string, params?: object, session?: string) => Promise<any>;
  listeners: Set<(method: string, params: any, session?: string) => void>;
  pages: Map<string, Page>;
  /** The program for the pages, built from src/sites. */
  program: string;
};
/** Where in a frame the program is. */
type Place = { session: string; world: number };
type Frame = Place & { page: Page; given?: boolean };

const WORLD = "aer";
const pause = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
const framesOf = (tree: any): string[] => [tree.frame.id, ...(tree.childFrames ?? []).flatMap(framesOf)];

export function holeLayer({ cdp, listeners, pages, program }: Around) {
  let paper: Paper = { ground: "#eceeed", dark: false, corner: true };
  const tops = new Map<string, string>(); // each page's main frame
  const frames = new Map<string, Frame>(); // those listened to, by the browser's own id for each
  const apart = new Map<string, Promise<string>>(); // the sessions with frames of other sites, which are targets of their own

  const run = async ({ session, world }: Place, expression: string, more: object = {}) => (await cdp("Runtime.evaluate", { expression, contextId: world, ...more }, session)).result;
  const worldIn = async (session: string, frameId: string): Promise<Place> => ({ session, world: (await cdp("Page.createIsolatedWorld", { frameId, worldName: WORLD }, session)).executionContextId });
  function sessionWith(id: string): Promise<string> {
    const known = apart.get(id);
    if (known) return known;
    const session = cdp("Target.attachToTarget", { targetId: id, flatten: true }).then(got => got.sessionId as string);
    apart.set(id, session);
    session.catch(() => apart.delete(id));
    return session;
  }

  /** Listens to a frame's program from here on, until the frame is gone or at another page. */
  async function join(page: Page, id: string, session: string): Promise<Frame> {
    const place = await worldIn(session, id).catch(async () => worldIn(await sessionWith(id), id));
    const known = frames.get(id);
    if (known?.session === place.session && known.world === place.world) return known;
    const frame: Frame = { ...place, page };
    frames.set(id, frame);
    // The page itself has the program from its start, and so have the frames that share its session.
    if (id !== tops.get(page.target) && !(await run(frame, "!!globalThis.aerHole")).value) await run(frame, program);
    void listen(id, frame);
    return frame;
  }
  async function listen(id: string, frame: Frame) {
    const still = () => frames.get(id) === frame;
    try {
      for (let missed = 0; still(); ) {
        const { objectId } = await run(frame, "globalThis.aerHole?.wanted()", { awaitPromise: true });
        if (!still()) return;
        if (objectId) await give(frame, objectId).catch(() => {});
        // Asked in the moment before the program had run in it, or a page it does not run in.
        else if (++missed > 4) return;
        else await pause(250);
      }
    } catch {
      // The frame went, or moved on.
    } finally {
      if (still()) frames.delete(id);
    }
  }
  async function give(frame: Frame, objectId: string) {
    const { node } = await cdp("DOM.describeNode", { objectId }, frame.session);
    void cdp("Runtime.releaseObject", { objectId }, frame.session).catch(() => {});
    if (node.frameId) return void (await join(frame.page, node.frameId, frame.session));
    const inside = node.shadowRoots?.find((root: any) => root.shadowRootType === "user-agent");
    if (!inside) return;
    const { object } = await cdp("DOM.resolveNode", { backendNodeId: inside.backendNodeId, executionContextId: frame.world }, frame.session);
    frame.given = true;
    await cdp("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: "function (paper) { aerHole.paper(paper); aerHole.take(this); }", arguments: [{ value: paper }] }, frame.session);
    void cdp("Runtime.releaseObject", { objectId: object.objectId }, frame.session).catch(() => {});
  }

  function arrived(page: Page, id: string, url: string) {
    // The next page's world may go by the same number as the last one's.
    frames.delete(tops.get(page.target) ?? "");
    tops.set(page.target, id);
    if (!/^(chrome|devtools)/.test(url)) void join(page, id, page.session).catch(() => {});
  }
  listeners.add((method, params, session) => {
    if (method === "Page.frameNavigated" && !params.frame.parentId) {
      const page = [...pages.values()].find(each => each.session === session);
      if (page) arrived(page, params.frame.id, params.frame.url);
    }
    if (method === "Target.detachedFromTarget") {
      for (const [id, held] of apart) void held.then(known => known === params.sessionId && apart.delete(id), () => {});
      for (const [id, frame] of frames) if (frame.session === params.sessionId) frames.delete(id);
    }
  });

  /** Gives a frame's program the video that is out, if it is that frame's. */
  async function giveOut(page: Page, id: string, session: string): Promise<boolean> {
    if (!(await run(await worldIn(session, id), "!!document.pictureInPictureElement")).value) return false;
    const frame = await join(page, id, session);
    const { objectId } = await run(frame, "globalThis.aerHole?.out()");
    if (objectId) await give(frame, objectId);
    return true;
  }
  const say = async (page: Page, what: string) => {
    const id = tops.get(page.target);
    if (id) await run(await worldIn(page.session, id), `globalThis.aerHole?.${what}()`, { userGesture: true }).catch(() => {});
  };

  return {
    async begin(page: Page) {
      const { frameTree } = await cdp("Page.getFrameTree", {}, page.session);
      arrived(page, frameTree.frame.id, frameTree.frame.url);
    },
    /** The person goes to another tab, and what plays goes out of its page; or they are back, and it comes home. */
    leave: (page: Page) => say(page, "leave"),
    home: (page: Page) => say(page, "home"),
    /**
     * A page has a video out. One in a component of the site's own, or in a
     * frame nobody has listened to, is only found by looking for it.
     */
    async out(page: Page) {
      const here = framesOf((await cdp("Page.getFrameTree", {}, page.session)).frameTree);
      for (const id of here) if (await giveOut(page, id, page.session).catch(() => false)) return;
      const known = new Set(here);
      const { targetInfos } = await cdp("Target.getTargets", { filter: [{ type: "iframe" }] });
      for (let next; (next = targetInfos.find((info: any) => known.has(info.parentFrameId) && !known.has(info.targetId))); ) {
        known.add(next.targetId);
        const session = await sessionWith(next.targetId);
        for (const id of framesOf((await cdp("Page.getFrameTree", {}, session)).frameTree)) {
          known.add(id);
          if (await giveOut(page, id, session).catch(() => false)) return;
        }
        if (![...frames.values()].some(frame => frame.session === session)) void cdp("Target.detachFromTarget", { sessionId: session }).catch(() => {});
      }
    },
    /** Another program, from a newer build. A page has it once it is loaded again: a video may be out of it now. */
    use(next: string) {
      program = next;
    },
    paper(now: Paper) {
      paper = now;
      for (const frame of frames.values()) if (frame.given) void run(frame, `globalThis.aerHole?.paper(${JSON.stringify(paper)})`).catch(() => {});
    },
    gone(target: string) {
      tops.delete(target);
      for (const [id, frame] of frames) if (frame.page.target === target) frames.delete(id);
    },
  };
}
