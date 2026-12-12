import { Link } from 'react-router-dom'
import Icon from '../components/Icon'
import { navItems } from '../config/navigation'

const descriptions = {
  '/daily-bytes-parser': 'Generate and publish daily English-learning content with Gemini.',
  '/static-parser': 'Run static analysis parsing on uploaded datasets.',
  '/ca-parser': 'Extract and validate CA-specific document data.',
  '/recall-game-parser': 'Generate and publish recall game content.',
  '/tnpsc-parser': 'Turn textbook PDFs into TNPSC exam question JSON with Gemini.',
  '/ca-qb-parser': 'Generate a full exam-style question bank from a day’s current affairs.',
  '/ca-translate': 'Auto-translate missing Tamil, Hindi, and Malayalam content straight into the sheet.',
  '/ca-month-repair': 'Calendar view of a month’s CA data — fetch missing days and republish.',
  '/daily-bytes-month-repair': 'Calendar view of a month’s Daily Bytes data — fetch missing days and republish.',
  '/recall-game-month-repair': 'Calendar view of a month’s Recall Game data — fetch missing days and republish.',
  '/ca-qb-month-repair': 'Calendar view of a month’s CA QB game data — fetch missing days and republish.',
  '/daily-bytes-topics-upload': 'Upload a new topics.json straight to the server and purge its CDN cache.',
  '/translation': 'Review and publish translated content to the staging bucket before it goes live.',
  '/ca-regenerate-month': 'Rebuild an entire month’s cas + questions from the sheet, with Malayalam, and republish.',
  '/ca-qb-regenerate-month': 'Rebuild an entire month’s question bank from published articles, with Malayalam, and republish.',
}

const tools = navItems.filter((item) => item.to !== '/')

function Dashboard() {
  return (
    <div className="page">
      <section className="welcome-card">
        <h2>Welcome back</h2>
        <p>Pick a tool below to get started. More tools will show up here as they're added.</p>
      </section>

      <div className="card-grid">
        {tools.map((tool) => (
          <Link key={tool.to} to={tool.to} className="tool-card">
            <span className="tool-card-icon">
              <Icon name={tool.icon} />
            </span>
            <div>
              <h3>{tool.label}</h3>
              <p>{descriptions[tool.to]}</p>
            </div>
          </Link>
        ))}
      </div>
    </div>
  )
}

export default Dashboard
