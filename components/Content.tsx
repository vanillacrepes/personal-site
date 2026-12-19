import Hero from "./Hero";

const LINKS = [
  { label: "a dark room", note: "pretty good game", href: "https://adarkroom.doublespeakgames.com/" },
  { label: "last.fm", note: "i like watching my mood swings", href: "https://www.last.fm/" },
  { label: "my github", note: "follow me, or don't :P", href: "https://github.com/vanillacrepes" },
  { label: "orchidaceae", note: "the playlist blessing your ears rn", href: "https://open.spotify.com/playlist/5gwWSmBG4CPtoSWxHkwbXU?si=96e2a144d78949ec" },
];

const TIERS = [
  ["s", "warframe"],
  ["s", "minecraft"],
  ["s", "any atlus game ever"],
  ["s", "hoyoverse games"],
  ["f", "valorant"],
  ["", "league of legends"],
];

export default function Content() {
  return (
    <>
      <Hero />
      <div className="content">
      <p className="hint">type help in the terminal ^^</p>

      <section data-section="about">
        <h2>~/about</h2>
        <p>
          hi. i’m someone, or ephemera, or vanillacrepes, or vi, or railey, depending on what I feel like.
        </p>
        <p>
          this my corner of the internet i keep for fun! 
          portfolios are government propaganda. i'm just here to mess around.
        </p>
        <p>
          fun facts: i stay up too late, i'm a college student, and i will update this again never.
        </p>
      </section>

      <section data-section="now">
        <h2>~/now</h2>
        <p className="dim">last updated december 2026</p>
        <div className="kv">
          <span className="key">reading</span>
          <span>
            omniscient reader's viewpoint (peak)
          </span>
        </div>
        <div className="kv">
          <span className="key">listening</span>
          <span>ella boh, ado, and everything else in my liked songs</span>
        </div>
        <div className="kv">
          <span className="key">playing</span>
          <span>warframe or doing hoyo dailies</span>
        </div>
        <div className="kv">
          <span className="key">making</span>
          <span>software projects, mostly. also some engineering stuff.</span>
        </div>
        <div className="kv">
          <span className="key">eating</span>
          <span>sweets, obviously</span>
        </div>
        <div className="kv">
          <span className="key">thinking</span>
          <span>i don't think</span>
        </div>
      </section>

      <section data-section="likes">
        <h2>~/likes</h2>
        <ul className="list list--plus">
          <li>the rain</li>
          <li>monster energy</li>
          <li>the soldering iron on my desk</li>
          <li>listening to music</li>
          <li>working out (a little bit)</li>
          <li>speaking of, ultimate frisbee</li>
          <li>a broken keyboard forgotten on my shelf</li>
        </ul>
        <p className="dim">and not so much:</p>
        <ul className="list list--minus">
          <li>5 million notifications</li>
          <li>early morning lectures</li>
          <li>people who take a whole large library desk for themselves</li>
          <li>the heat</li>
        </ul>
      </section>

      <section data-section="games">
        <h2>~/games</h2>
        <p>the official tier list of games/franchises according to moi.</p>
        {TIERS.map(([rank, label]) => (
          <div className="tier" key={label}>
            <span className="tier-rank">{rank}</span>
            <span>{label}</span>
          </div>
        ))}
        <p className="dim" style={{ marginTop: "0.75rem" }}>
          complaints may be left in the guestbook.
        </p>
      </section>

      {/* <section data-section="notes">
        <h2>~/notes</h2>
        <p>small things i don’t want to forget.</p>
        <ul className="list list--plus">
          <li>text your friends first.</li>
          <li>the good days look ordinary while you’re in them.</li>
          <li>drink water. go outside. the internet will keep.</li>
          <li>everything is temporary, including this page.</li>
          <li>write it down before it’s gone.</li>
        </ul>
      </section> */}

      <section data-section="links">
        <h2>~/links</h2>
        <p>elsewhere on the internet:</p>
        {/* swap the "#" hrefs for real urls */}
        {LINKS.map((l) => (
          <div className="kv" key={l.label}>
            <a className="key" href={l.href}>
              {l.label}
            </a>
            <span>{l.note}</span>
          </div>
        ))}
      </section>

      <section data-section="guestbook">
        <h2>~/guestbook</h2>
        <p>notes left by people who passed through.</p>
        {/* <p className="note">
          i found this site at 2am and i stayed. <span className="dim">a stranger</span>
        </p> */}
        <p className="note">
          the boot sequence is completely unnecessary and i love it.{" "}
          <span className="dim">ei</span>
        </p>
        {/* <p className="note">
          the tier list is wrong. raisins are fine.{" "}
          <span className="dim">a raisin enthusiast</span>
        </p>
        <p className="note">
          memento vivere. <span className="dim">anon</span>
        </p> */}
        <p className="dim">want to sign too? the pen is still being built.</p>
      </section>

      <footer className="foot">
        <p>last updated december 2026</p>
        <p>best viewed at 3am</p>
        <p>no cookies were harmed</p>
      </footer>
      </div>
    </>
  );
}