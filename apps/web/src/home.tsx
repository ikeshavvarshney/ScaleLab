import { ArrowRight, GitCompareArrows, History, Workflow, Zap } from 'lucide-react'
import workbench from '../../../docs/screenshots/workbench.png'
import './home.css'

export function Home() {
  return (
    <div className="home">
      <header className="home-header">
        <a className="brand" href="#" aria-label="ScaleLab home">
          <img src="/favicon.svg" width="34" height="34" alt="" />
          <strong>ScaleLab</strong>
        </a>
        <a className="home-nav-link" href="#features">
          How it works
        </a>
      </header>
      <main className="home-main">
        <section className="home-hero" aria-labelledby="home-title">
          <div className="home-intro">
            <p className="home-kicker">Distributed systems simulator</p>
            <h1 id="home-title">
              See where your <span>system breaks.</span>
            </h1>
            <p className="home-description">
              Build an architecture, send traffic through it, and see what changes when you add capacity or
              take a service offline. Every run happens in your browser.
            </p>
            <a className="button primary home-launch" href="#workbench">
              Open workbench <ArrowRight size={18} />
            </a>
            <p className="home-start">Start with the editable e-commerce flash sale example.</p>
          </div>
          <figure className="home-preview">
            <figcaption>
              <Workflow size={15} /> E-commerce flash sale
            </figcaption>
            <img
              src={workbench}
              width="1366"
              height="768"
              alt="ScaleLab workbench showing the flash sale architecture, its traffic metrics, and the component inspector"
              decoding="async"
            />
          </figure>
        </section>
        <section id="features" className="home-features" aria-label="What you can do in ScaleLab">
          <article>
            <Zap size={21} />
            <h2>Inject failures</h2>
            <p>Schedule outages and partitions. Follow the traffic and inspect which requests fail.</p>
          </article>
          <article>
            <History size={21} />
            <h2>Replay a run</h2>
            <p>Jump to any point in simulated time and trace a request through queues and links.</p>
          </article>
          <article>
            <GitCompareArrows size={21} />
            <h2>Compare a change</h2>
            <p>Use the same seeded workload to measure how a design change affects latency and failures.</p>
          </article>
        </section>
      </main>
    </div>
  )
}
