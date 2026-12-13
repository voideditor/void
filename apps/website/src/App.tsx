import { datasets, ratio, result } from "./benchmarks";
import { Race } from "./Race";

const REPO_URL = "https://github.com/andrewpareles/void";

const large = datasets.find((d) => d.id === "large")!;
const medium = datasets.find((d) => d.id === "medium")!;
const cowLarge = result(large, "cow");
const gitLarge = result(large, "git");

const steps = [
  {
    title: "Register",
    body: (
      <>
        Git registers the new folder as a worktree (with <code>--no-checkout</code>) without writing a single file.
      </>
    ),
  },
  {
    title: "Clone",
    body: (
      <>
        One <code>clonefile()</code> call per top-level folder copies the whole tree. The copies share disk blocks
        with your checkout until either side changes a file.
      </>
    ),
  },
  {
    title: "Reuse git's index",
    body: (
      <>
        Git caches each file's inode and timestamps. That cache is copied and pointed at the clones, so git doesn't
        re-read every file to trust them.
      </>
    ),
  },
  {
    title: "Clean up and switch",
    body: (
      <>
        Uncommitted changes are undone, untracked files dropped, and your branch checked out. Only files that
        actually differ get written.
      </>
    ),
  },
];

function Logo() {
  return (
    <svg width="24" height="24" viewBox="0 0 32 32" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="5" fill="currentColor" opacity="0.4" />
      <rect x="11" y="11" width="18" height="18" rx="5" fill="currentColor" />
    </svg>
  );
}

export default function App() {
  return (
    <>
      <header id="top" className="site-header page">
        <a className="brand" href="#top">
          <Logo />
          Efficient Worktrees
        </a>
        <nav aria-label="Main">
          <a href="#race">Benchmark</a>
          <a href="#how">How it works</a>
          <a href="#try">Try it</a>
          <a href={REPO_URL}>GitHub</a>
        </nav>
      </header>

      <main>
        <section className="hero page">
          <p className="eyebrow">Copy-on-write git worktrees</p>
          <h1>New worktrees, ready to run.</h1>
          <p className="lede">
            Instead of writing out every file, Efficient Worktrees clones your checkout on disk. Your node_modules,
            .env and build caches come along, and the new worktree costs almost no space.
          </p>
          <div className="hero-actions">
            <a className="button primary" href="#race">
              Watch the race
            </a>
            <a className="button" href="#try">
              Try it
            </a>
          </div>
          <dl className="stats">
            <div>
              <dt>faster than git worktree add</dt>
              <dd>{ratio(gitLarge.seconds, cowLarge.seconds)}</dd>
            </div>
            <div>
              <dt>less disk per worktree</dt>
              <dd>{ratio(gitLarge.diskMB, cowLarge.diskMB)}</dd>
            </div>
            <div>
              <dt>node_modules, .env and build caches</dt>
              <dd>Included</dd>
            </div>
          </dl>
          <p className="note">Measured on a repo with 100k tracked files and a 150k-file node_modules.</p>
        </section>

        <section id="race" className="section page">
          <h2>Watch it race</h2>
          <p className="section-lede">
            Each bar replays a measured run at real speed. Git writes every file from scratch and leaves out your
            ignored files; Efficient Worktrees clones the folder and fixes up git's view of it.
          </p>
          <Race />
        </section>

        <section id="how" className="section page">
          <h2>How it works</h2>
          <p className="section-lede">
            The cloning is the easy part. The trick is convincing git that the clones are unchanged without
            re-reading them.
          </p>
          <ol className="steps">
            {steps.map((s) => (
              <li key={s.title}>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="try" className="section page">
          <h2>Try it</h2>
          <pre>
            <code>
              <span className="comment"># no dependencies beyond Python 3.9+ and git</span>
              {"\n"}git clone {REPO_URL} ~/void
              {"\n\n"}
              <span className="comment"># then, inside any git repo</span>
              {"\n"}python3 ~/void/packages/cow-worktree/cow_worktree.py my-feature -v
            </code>
          </pre>
          <ul className="fine-print">
            <li>
              Prefer a command? <code>pipx install ~/void/packages/cow-worktree</code> gives you{" "}
              <code>cow-worktree my-feature</code>.
            </li>
            <li>
              Clones on APFS (macOS), btrfs or XFS (Linux), and ReFS or a Dev Drive (Windows). Anywhere else
              it's a normal checkout.
            </li>
            <li>
              On tiny repos plain git is faster: the extra steps cost a few hundred milliseconds up front and pay
              off as the repo grows.
            </li>
            <li>
              Using Claude Code? It can create its worktrees this way through a <code>WorktreeCreate</code> hook. See{" "}
              <a href={`${REPO_URL}/tree/main/packages/cow-worktree`}>packages/cow-worktree</a>.
            </li>
          </ul>
        </section>
      </main>

      <footer className="footer page">
        <p>
          Measured with <code>packages/cow-worktree/bench/bench.py</code> on an {large.machine} (APFS) with git{" "}
          {large.git}, {large.date}.
          Synthetic repos shaped like a JS monorepo; medians of {medium.runs} runs (medium) and {large.runs} runs
          (large).
        </p>
      </footer>
    </>
  );
}
