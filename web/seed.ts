import { db } from './src/db'
import { plans } from './src/db/schema'

const FREE_LIMITS = {
  maxDocs: 5,
  maxMembers: 3,
  maxConcurrent: 2,
  historyDays: 7,
  features: {
    pdf_export: false,
    suggestions: false,
    comments: true,
    custom_domain: false,
  },
}

const PRO_LIMITS = {
  maxDocs: 1000000,
  maxMembers: 25,
  maxConcurrent: 20,
  historyDays: null,
  features: {
    pdf_export: true,
    suggestions: true,
    comments: true,
    custom_domain: true,
  },
}

async function main() {
  for (const [name, limits] of [
    ['free', FREE_LIMITS],
    ['pro', PRO_LIMITS],
  ] as const) {
    await db
      .insert(plans)
      .values({ name, limits: JSON.stringify(limits) })
      .onConflictDoUpdate({
        target: plans.name,
        set: { limits: JSON.stringify(limits) },
      })
    console.log(`✅ Plan "${name}" listo`)
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Error en seed:', err)
    process.exit(1)
  })
