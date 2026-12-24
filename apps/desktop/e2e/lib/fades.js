// A page's loader going (renderer/ui/PageLoading.tsx): it fades out over what it waited for, never there one frame, gone the next.

/** Whether one's seen part faded, with `content` (a selector) under it: asked before it goes. */
const fadesOver = (page, content) =>
  page.waitForFunction((content) => {
    const going = document.querySelector("body > .page-loading-mark.left");
    const opacity = going && Number(getComputedStyle(going).opacity);
    return opacity > 0 && opacity < 1 && !!document.querySelector(content);
  }, content, { timeout: 20000 }).then(() => true, () => false);

module.exports = { fadesOver };
