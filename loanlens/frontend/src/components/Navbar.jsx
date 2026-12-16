export default function Navbar({mode}) {
  return <>
    <a href="#review" className="skip">Skip to case</a>
    <header><div className="wrap header-inner">
      <div className="brand"><a href="/" aria-label="Nori home">Nori</a> <a href="/bank/">Bank review</a> <a href="/creditmatch/">CreditMatch</a></div>
      <span className="mode">{mode}</span>
    </div></header>
  </>;
}
