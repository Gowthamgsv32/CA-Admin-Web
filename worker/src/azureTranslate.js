// Thin wrapper around the Azure Translator REST API (v3) — translates a
// batch of plain-text strings into one target language in a single call.
// Replaces Google Cloud Translation as CA Translate's translation engine:
// Azure's free tier is 2M characters/month (vs Google's 500K) and it
// supports Hindi, Tamil, and Malayalam, the three languages this needs.
const ENDPOINT = 'https://api.cognitive.microsofttranslator.com'

export async function azureTranslateBatch(env, texts, targetLang) {
  if (texts.length === 0) return []

  const key = env.AZURE_TRANSLATOR_KEY
  const region = env.AZURE_TRANSLATOR_REGION
  if (!key || !region) {
    throw new Error('Azure Translator not configured (AZURE_TRANSLATOR_KEY / AZURE_TRANSLATOR_REGION).')
  }

  // Azure caps a single call at 100 array elements (and 50,000 characters
  // total) — chunk the same way the old Google integration did.
  const CHUNK = 100
  const results = []
  for (let i = 0; i < texts.length; i += CHUNK) {
    const chunk = texts.slice(i, i + CHUNK)
    const res = await fetch(`${ENDPOINT}/translate?api-version=3.0&from=en&to=${targetLang}`, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': key,
        'Ocp-Apim-Subscription-Region': region,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(chunk.map((text) => ({ Text: text }))),
    })
    const body = await res.json()
    if (!res.ok) {
      throw new Error(body.error?.message || `Azure Translator request failed for "${targetLang}" (${res.status})`)
    }
    results.push(...body.map((item) => item.translations[0].text))
  }
  return results
}
