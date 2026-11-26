import { useEffect, useRef, useState } from "react";
import { decodeShare, encodeShare, listShares, POST_TITLE, REPO, shareFile, type ShareKind } from "../community";
import { EXAMPLES } from "../script/examples";
import { downloadProfile, PROFILE_LIMIT, readProfile, type Profile } from "../profiles";

const STARTER_PACK = ["Sequence with confirmation", "Depth actions", "Text snippet"]
  .map(name => EXAMPLES.find(example => example.name === name)!)
  .map(({name, src}) => ({name, src}));

export default function Community({ onProfile }: { onProfile: (profile: Profile) => void }) {
  const [posts, setPosts] = useState<Awaited<ReturnType<typeof listShares>> | null>(null);
  const [filter, setFilter] = useState<ShareKind | "all">("all");
  const [query, setQuery] = useState("");
  const [compose, setCompose] = useState(false);
  const composerTitle = useRef<HTMLInputElement>(null);
  const openComposer = () => {
    setCompose(true);
    requestAnimationFrame(() => composerTitle.current?.focus());
  };
  const [title, setTitle] = useState("");
  const [draft, setDraft] = useState<{kind: ShareKind; payload: string} | null>(null);
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    listShares(abort.signal).then(setPosts).catch((error) => {
      if (!abort.signal.aborted) setLoadError(String(error));
    });
    return () => abort.abort();
  }, [revision]);
  const body = draft ? "Describe your setup here.\n\nmirage68:" + draft.payload : "";
  const postTitle = draft ? POST_TITLE[draft.kind] + " " + title.trim() : "";
  const postUrl = REPO + "/issues/new?" + new URLSearchParams({ title: postTitle, body });
  const needle = query.trim().toLowerCase();
  const visible = posts?.filter((post) => (filter === "all" || filter === post.kind) &&
    (post.title + " " + post.author).toLowerCase().includes(needle));

  const showStarter = filter !== "profile" && "mirage starter script pack".includes(needle);

  return <div className="page community-page">
    <div className="library-header">
      <div><h1>Community</h1><p>Browse presets and script packs for the WIN68 HE.</p></div>
      <button className="btn primary" onClick={openComposer}>Share a setup</button>
    </div>
    <div className={compose ? "community-workspace composing" : "community-workspace"}>
      <section className="community-feed" aria-label="Shared setups">
        <div className="feed-tools">
          <div className="feed-filters" aria-label="Filter by type">
            {([["all", "All"], ["profile", "Presets"], ["scripts", "Script packs"]] as const).map(([value, label]) =>
              <button key={value} className={filter === value ? "active" : ""} aria-pressed={filter === value}
                onClick={() => setFilter(value)}>{label}</button>)}
          </div>
          <input type="search" aria-label="Search shares" placeholder="Search shares" value={query}
            onChange={(event) => setQuery(event.target.value)} />
        </div>
        {showStarter && <article className="exchange-item">
          <div><h4>Mirage starter script pack</h4><p className="hint">Built-in examples · Sequence, depth, and text</p></div>
          <button className="btn" onClick={() => downloadProfile(JSON.stringify(STARTER_PACK, null, 2),
            "mirage68-starter-scripts.json")}>Download starter pack</button>
        </article>}
        {loadError && <div className="feed-state"><p role="status">{loadError}</p><a href={REPO + "/issues"}>Browse on GitHub</a> <button className="link" onClick={() => { setLoadError(""); setRevision(n => n + 1); }}>Retry</button></div>}
        {!posts && !loadError && <div className="feed-state"><p role="status">Loading community posts…</p></div>}
        {visible?.length === 0 && <div className="feed-state">
          <h2>{posts?.length ? "No matching shares" : "No community posts yet"}</h2>
          <p>{posts?.length ? "Try another search or filter." : "Share a preset or script pack to start the collection."}</p>
          {!posts?.length && <button className="btn" onClick={openComposer}>Share a setup</button>}
        </div>}
        {visible?.map(post => <article className="exchange-item" key={post.number}>
          <div><h4>{post.title || "Untitled share"}</h4>
            <p className="hint">{post.kind === "profile" ? "Preset" : "Scripts"} · @{post.author}</p></div>
          <div className="btnrow">
            <button className="btn" onClick={async () => {
              try {
                const item = await decodeShare(post.encoded);
                if (item.kind !== post.kind) throw new Error("The attachment type does not match the post.");
                if (item.kind === "profile") onProfile(readProfile(item.text));
                else downloadProfile(item.text, "mirage68-community-scripts.json");
              } catch (error) { setMessage(String(error)); }
            }}>{post.kind === "profile" ? "Review preset" : "Download scripts"}</button>
            <a href={post.url} className="btn" target="_blank" rel="noreferrer">Discuss ({post.comments})</a>
          </div>
        </article>)}
        {posts && <div className="community-refresh"><button className="link" onClick={() => {
          setLoadError(""); setPosts(null); setRevision(n => n + 1);
        }}>Refresh GitHub posts</button></div>}
        {!compose && message && <p role="status">{message}</p>}
      </section>
      {compose && <section className="share-composer" aria-label="New share">
        <div className="composer-heading"><h2>New share</h2><button className="link" onClick={() => setCompose(false)}>Close</button></div>
        <p>Attach a JSON export from Profiles or Scripts.</p>
        <label className="flash-file">Post title <input ref={composerTitle} value={title} maxLength={80} onChange={e => setTitle(e.target.value)} /></label>
        <label className="flash-file">Choose an export <input type="file" accept=".json,application/json"
          onChange={async event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (!file) return;
            setDraft(null);
            setMessage("");
            try {
              if (file.size > PROFILE_LIMIT) throw new Error("File exceeds 64 KB.");
              const item = shareFile(await file.text());
              setDraft({kind: item.kind, payload: await encodeShare(item.text)});
            } catch (error) { setMessage(String(error)); }
          }} /></label>
        {draft && title.trim() && (postUrl.length < 7500
          ? <a className="btn primary" href={postUrl} target="_blank" rel="noreferrer">Review post on GitHub</a>
          : <><p>Copy this content into a GitHub issue. Keep the title and attachment line intact.</p>
            <textarea readOnly aria-label="Post title and body" value={postTitle + "\n\n" + body} />
            <a className="btn primary" href={REPO + "/issues/new?" + new URLSearchParams({title: postTitle})}
              target="_blank" rel="noreferrer">Open GitHub issue draft</a></>)}
        <p className="hint">Review and publish the post on GitHub.</p>
        {message && <p role="status">{message}</p>}
      </section>}
    </div>
  </div>;
}
