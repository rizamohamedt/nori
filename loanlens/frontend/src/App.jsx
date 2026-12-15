import { useState, useContext, useCallback, useEffect } from "react";
import UserState from "./context/UserState";
import { userContext } from "./context/userContext";
import Navbar from "./components/Navbar";
import Home from "./pages/home/Home";
import Outcomes from "./pages/Outcomes";

function Workspace({initial}) {
  const { editing, busy } = useContext(userContext);
  return <div aria-busy={busy}>
    {editing ? <Home initial={initial} /> : <Outcomes />}
  </div>;
}

function Case({initial}) {
  const host = "/api/loanlens";
  const [alert, setAlert] = useState(null);
  const showAlert = useCallback((message, type) => setAlert(message ? {
    msg: message, type: type,
  } : null), []);
  return <UserState prop={{ showAlert, host }}>
    {alert && <p role="alert" className="error">{alert.msg}</p>}
    <Workspace initial={initial} />
  </UserState>;
}

function App() {
  const [slot, setSlot] = useState(0);
  const [mode, setMode] = useState("Checking mode…");
  useEffect(() => {
    fetch('/api/mode').then(r => r.json()).then(data => {
      const provider = data.provider === 'gateway' ? 'Gateway' : data.provider === 'ollama' ? 'Ollama' : 'Live session';
      setMode(data.live ? 'TrueForge · ' + provider : 'Local rehearsal · No AI');
    }).catch(() => setMode("Mode unavailable"));
  }, []);
  return <>
    <Navbar mode={mode}/>
    <main className="wrap" id="review">
      <div className="intro">
        <div><div className="kicker">LoanLens · Document review</div><h1>Loan file review</h1></div>
        <div className="switch" role="group" aria-label="Independent cases">
          {['Case A','Case B'].map((name,i) =>
            <button key={name} aria-pressed={slot === i} onClick={() => setSlot(i)}>{name}</button>)}
        </div>
      </div>
      {['complete','conflict'].map((example,i) =>
        <div key={example} hidden={slot !== i}><Case initial={example}/></div>)}
      <footer>Use synthetic records only. A mock review note cannot grant or deny credit.</footer>
    </main>
  </>;
}
export default App;
