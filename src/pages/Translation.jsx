import { useEffect, useRef, useState } from 'react'
import { TESTING_CA_ROOT_URL, WORKER_URL } from '../config/api'
import { fetchFresh } from '../utils/freshFetch'
import { bytesToBase64, createZip } from '../utils/zip'

const KEY_PREFIX = 'testing-ca'

const TABS = [
  { id: 'ca', label: 'CA' },
  { id: 'ca-qb', label: 'CA QB' },
  { id: 'daily-bytes', label: 'Daily Bytes' },
  { id: 'recall', label: 'Recall' },
  { id: 'reader-engine', label: 'Reader Engine' },
]

async function publishFiles(files) {
  const res = await fetch(`${WORKER_URL}/publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ files }),
  })
  const result = await res.json()
  return result.results || []
}

async function purgeCdn(keys) {
  const res = await fetch(`${WORKER_URL}/purge-cdn`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ files: keys }),
  })
  const result = await res.json()
  return res.ok && result.success
    ? { success: true }
    : { success: false, error: result.error || `Request failed (${res.status})` }
}

function CaTranslationTab() {
  const [rootText, setRootText] = useState('')
  const [rootLoading, setRootLoading] = useState(true)
  const [rootLoadError, setRootLoadError] = useState('')

  const [rootPublishing, setRootPublishing] = useState(false)
  const [rootPublishStatus, setRootPublishStatus] = useState(null)
  const [rootPurgeStatus, setRootPurgeStatus] = useState(null)

  const fileInputRef = useRef(null)
  const [uploadFileName, setUploadFileName] = useState('')
  const [uploadText, setUploadText] = useState('')
  const [uploadParseError, setUploadParseError] = useState('')
  const [uploadPublishing, setUploadPublishing] = useState(false)
  const [uploadPublishStatus, setUploadPublishStatus] = useState(null)
  const [uploadPurgeStatus, setUploadPurgeStatus] = useState(null)

  async function loadRoot() {
    setRootLoadError('')
    setRootLoading(true)
    try {
      const res = await fetchFresh(TESTING_CA_ROOT_URL)
      if (!res.ok) throw new Error(`Failed to load root.json (${res.status})`)
      const data = await res.json()
      setRootText(JSON.stringify(data, null, 2))
    } catch (err) {
      setRootLoadError(err.message)
    } finally {
      setRootLoading(false)
    }
  }

  useEffect(() => {
    loadRoot()
  }, [])

  async function handlePublishRoot() {
    setRootPublishStatus(null)
    setRootPurgeStatus(null)

    let parsed
    try {
      parsed = JSON.parse(rootText)
    } catch (err) {
      setRootPublishStatus({ type: 'error', message: `Invalid JSON: ${err.message}` })
      return
    }

    setRootPublishing(true)
    try {
      const key = `${KEY_PREFIX}/root.json`
      const [result] = await publishFiles([{ key, contentType: 'application/json', body: JSON.stringify(parsed) }])

      if (!result?.success) {
        setRootPublishStatus({ type: 'error', message: result?.error || 'Upload failed.' })
        return
      }
      setRootPublishStatus({ type: 'success', message: `Uploaded ${key}.` })

      const purgeResult = await purgeCdn([key])
      setRootPurgeStatus(
        purgeResult.success
          ? { type: 'success', message: 'CDN cache purge succeeded.' }
          : { type: 'error', message: `CDN cache purge failed: ${purgeResult.error}` }
      )
    } catch (err) {
      setRootPublishStatus({ type: 'error', message: `Publish failed: ${err.message}` })
    } finally {
      setRootPublishing(false)
    }
  }

  function handleUploadFileChange(e) {
    const file = e.target.files?.[0]
    setUploadPublishStatus(null)
    setUploadPurgeStatus(null)
    if (!file) return

    setUploadFileName(file.name)
    setUploadParseError('')
    setUploadText('')

    const reader = new FileReader()
    reader.onload = () => {
      const text = String(reader.result)
      try {
        JSON.parse(text) // validate only — published verbatim below
        setUploadText(text)
      } catch (err) {
        setUploadParseError(`Invalid JSON: ${err.message}`)
      }
    }
    reader.onerror = () => setUploadParseError('Failed to read the file.')
    reader.readAsText(file)
  }

  async function handlePublishUpload() {
    if (!uploadText || !uploadFileName) return
    setUploadPublishStatus(null)
    setUploadPurgeStatus(null)
    setUploadPublishing(true)

    try {
      const baseName = uploadFileName.replace(/\.json$/i, '')
      const jsonKey = `${KEY_PREFIX}/${baseName}.json`
      const zipKey = `${KEY_PREFIX}/${baseName}.zip`

      const zipBytes = createZip([{ name: `${baseName}.json`, data: new TextEncoder().encode(uploadText) }])

      const files = [
        { key: jsonKey, contentType: 'application/json', body: uploadText },
        { key: zipKey, contentType: 'application/zip', bodyBase64: bytesToBase64(zipBytes) },
      ]
      const results = await publishFiles(files)
      const failed = results.filter((r) => !r.success)

      if (failed.length > 0) {
        setUploadPublishStatus({
          type: 'error',
          message: `Failed to upload: ${failed.map((f) => `${f.key} (${f.error})`).join('; ')}`,
        })
        return
      }
      setUploadPublishStatus({ type: 'success', message: `Uploaded ${jsonKey} and ${zipKey}.` })

      const purgeResult = await purgeCdn([jsonKey, zipKey])
      setUploadPurgeStatus(
        purgeResult.success
          ? { type: 'success', message: 'CDN cache purge succeeded.' }
          : { type: 'error', message: `CDN cache purge failed: ${purgeResult.error}` }
      )
    } catch (err) {
      setUploadPublishStatus({ type: 'error', message: `Publish failed: ${err.message}` })
    } finally {
      setUploadPublishing(false)
    }
  }

  return (
    <>
      <section className="form-card">
        <h3>root.json</h3>
        <p className="field-hint">{TESTING_CA_ROOT_URL}</p>

        {rootLoading && <p className="field-hint">Loading root.json…</p>}
        {rootLoadError && <div className="alert alert-error">{rootLoadError}</div>}

        {!rootLoading && !rootLoadError && (
          <label className="field">
            <span>root.json (editable)</span>
            <textarea
              className="textarea-mono"
              rows={16}
              value={rootText}
              onChange={(e) => setRootText(e.target.value)}
            />
          </label>
        )}

        {rootPublishStatus && (
          <div className={`alert ${rootPublishStatus.type === 'success' ? 'alert-success' : 'alert-error'}`}>
            {rootPublishStatus.message}
          </div>
        )}
        {rootPurgeStatus && (
          <div className={`alert ${rootPurgeStatus.type === 'success' ? 'alert-success' : 'alert-error'}`}>
            {rootPurgeStatus.message}
          </div>
        )}

        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={loadRoot} disabled={rootLoading}>
            Refresh
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handlePublishRoot}
            disabled={rootLoading || rootPublishing}
          >
            {rootPublishing ? 'Publishing…' : 'Publish root.json'}
          </button>
        </div>
      </section>

      <section className="form-card">
        <h3>Upload content JSON</h3>
        <p className="field-hint">
          Picks a local .json file, zips it (same content, unchanged), and uploads both the .json and the .zip to{' '}
          <code>{KEY_PREFIX}/</code> — e.g. <code>11-2026.json</code> also publishes <code>11-2026.zip</code>.
        </p>

        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={() => fileInputRef.current?.click()}>
            Choose JSON file
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleUploadFileChange}
            style={{ display: 'none' }}
          />
        </div>
        {uploadFileName && <p className="field-hint">Selected: {uploadFileName}</p>}
        {uploadParseError && <div className="alert alert-error">{uploadParseError}</div>}

        {uploadPublishStatus && (
          <div className={`alert ${uploadPublishStatus.type === 'success' ? 'alert-success' : 'alert-error'}`}>
            {uploadPublishStatus.message}
          </div>
        )}
        {uploadPurgeStatus && (
          <div className={`alert ${uploadPurgeStatus.type === 'success' ? 'alert-success' : 'alert-error'}`}>
            {uploadPurgeStatus.message}
          </div>
        )}

        <div className="form-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={handlePublishUpload}
            disabled={!uploadText || uploadPublishing}
          >
            {uploadPublishing ? 'Publishing…' : 'Publish JSON + ZIP to Server'}
          </button>
        </div>
      </section>
    </>
  )
}

function ComingSoonTab({ label }) {
  return (
    <section className="form-card">
      <h3>{label}</h3>
      <p className="field-hint">Not built yet — coming in a later update.</p>
    </section>
  )
}

function Translation() {
  const [activeTab, setActiveTab] = useState('ca')

  return (
    <div className="page">
      <section className="welcome-card">
        <h2>Translation</h2>
        <p>Review and publish translated content to the staging bucket before it goes live.</p>
      </section>

      <div className="button-row" style={{ marginBottom: 16 }}>
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`btn ${activeTab === tab.id ? 'btn-primary' : 'btn-ghost'}`}
            aria-pressed={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'ca' && <CaTranslationTab />}
      {activeTab === 'ca-qb' && <ComingSoonTab label="CA QB" />}
      {activeTab === 'daily-bytes' && <ComingSoonTab label="Daily Bytes" />}
      {activeTab === 'recall' && <ComingSoonTab label="Recall" />}
      {activeTab === 'reader-engine' && <ComingSoonTab label="Reader Engine" />}
    </div>
  )
}

export default Translation
