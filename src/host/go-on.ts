// Something left unfinished is opened again (src/shell/begun.ts), and the
// page it plays on is to put it back where it was. The page's own program
// does that (src/sites/go-on.ts); from here it is asked, in each of the page's
// frames, until the player has come and holds the thing. Asked as the person:
// a page may not start playing unless they had a hand in it.
//
// A player in a frame of another site is not looked into. There the person
// starts it, and the shell puts it at its place by the buttons the site offers.
type Page = { target: string; session: string; url: string };
type Around = {
  cdp: (method: string, params?: object, session?: string) => Promise<any>;
  pages: Map<string, Page>;
  /** Whether two addresses are the same thing to go on with. */
  same: (a: string, b: string) => boolean;
};

const WORLD = "aer";
const pause = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
const framesOf = (tree: any): string[] => [tree.frame.id, ...(tree.childFrames ?? []).flatMap(framesOf)];
/** How long a page is given to show its player, and how often it is asked. */
const PATIENCE = 30000;
const EVERY = 400;

export function goOnLayer({ cdp, pages, same }: Around) {
  // One at a time: asking for another gives up on the one before.
  let turn = 0;

  async function ask(page: Page, at: number, length: number): Promise<boolean> {
    const { frameTree } = await cdp("Page.getFrameTree", {}, page.session);
    for (const frameId of framesOf(frameTree)) {
      const { executionContextId } = await cdp("Page.createIsolatedWorld", { frameId, worldName: WORLD }, page.session);
      const done = await cdp("Runtime.evaluate", { expression: `globalThis.aerGoOn ? aerGoOn(${at}, ${length}) : false`, contextId: executionContextId, returnByValue: true, userGesture: true }, page.session);
      if (done.result?.value === true) return true;
    }
    return false;
  }

  return {
    /** Answers whether the page took it up. */
    async goOn(url: string, at: number, length: number): Promise<boolean> {
      if (!(at >= 0) || !(length > 0)) return false;
      const mine = ++turn;
      for (const until = Date.now() + PATIENCE; Date.now() < until && mine === turn; await pause(EVERY)) {
        // The tab may not have come to its page yet, or not be there any more.
        const page = [...pages.values()].find(each => same(each.url, url));
        if (page && (await ask(page, at, length).catch(() => false))) return true;
      }
      return false;
    },
  };
}
