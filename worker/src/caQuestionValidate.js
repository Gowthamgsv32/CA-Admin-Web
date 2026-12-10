// Gemini occasionally drops a field from a CA question object despite the
// prompt explicitly asking for it — most often one of the newer Malayalam
// fields, since they're the ones added most recently to an already-large
// schema. Catching that here turns a silently-incomplete question into a
// clear per-article failure, which the frontend's existing Retry button
// already knows how to recover from, instead of quietly publishing content
// with a missing Malayalam (or any other) field.
const REQUIRED_STRING_FIELDS = [
  'q', 'q_ta', 'q_hi', 'q_ml',
  'o_a', 'o_a_ta', 'o_a_hi', 'o_a_ml',
  'o_b', 'o_b_ta', 'o_b_hi', 'o_b_ml',
  'o_c', 'o_c_ta', 'o_c_hi', 'o_c_ml',
  'o_d', 'o_d_ta', 'o_d_hi', 'o_d_ml',
  'exp', 'exp_ta', 'exp_hi', 'exp_ml',
  'ca_c',
]

export function findMissingCaQuestionFields(data) {
  const issues = []
  data.forEach((q, i) => {
    const missing = REQUIRED_STRING_FIELDS.filter((f) => !(typeof q?.[f] === 'string' && q[f].trim()))
    if (missing.length > 0) issues.push({ index: i, missing })
  })
  return issues
}
