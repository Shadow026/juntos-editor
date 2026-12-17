import test from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import * as Y from 'yjs'

type Side = 0 | 1

interface Op {
  side: Side
  kind: 'insert' | 'delete'
  pos: number
  text: string
  len: number
}

const opArb: fc.Arbitrary<Op> = fc.record({
  side: fc.constantFrom<Side>(0, 1),
  kind: fc.constantFrom<'insert' | 'delete'>('insert', 'delete'),
  pos: fc.nat(300),
  text: fc.string({ minLength: 1, maxLength: 12 }),
  len: fc.integer({ min: 1, max: 10 }),
})

const scenarioArb = fc.record({
  // Exactamente 100 operaciones aleatorias por escenario
  ops: fc.array(opArb, { minLength: 100, maxLength: 100 }),
  // Claves para entregar los updates en un orden arbitrario
  deliveryKeys: fc.array(fc.integer({ min: 0, max: 1_000_000 }), {
    minLength: 100,
    maxLength: 100,
  }),
})

/** Aplica una operación localmente y devuelve el update incremental de Yjs. */
function applyLocalOp(doc: Y.Doc, op: Op): Uint8Array | null {
  const text = doc.getText('content')
  let update: Uint8Array | null = null

  const onUpdate = (u: Uint8Array) => {
    update = u
  }
  doc.on('update', onUpdate)
  doc.transact(() => {
    if (op.kind === 'insert') {
      const pos = Math.min(op.pos, text.length)
      text.insert(pos, op.text)
    } else if (text.length > 0) {
      const pos = Math.min(op.pos, text.length - 1)
      const len = Math.min(op.len, text.length - pos)
      if (len > 0) text.delete(pos, len)
    }
  })
  doc.off('update', onUpdate)
  return update
}

test('dos clientes convergen tras 100 operaciones aleatorias entregadas en orden arbitrario', () => {
  fc.assert(
    fc.property(scenarioArb, ({ ops, deliveryKeys }) => {
      const docA = new Y.Doc()
      const docB = new Y.Doc()

      // Cada cliente aplica sus operaciones en local (offline), en su propio orden
      const updatesA: Uint8Array[] = []
      const updatesB: Uint8Array[] = []

      for (const op of ops) {
        if (op.side === 0) {
          const u = applyLocalOp(docA, op)
          if (u) updatesA.push(u)
        } else {
          const u = applyLocalOp(docB, op)
          if (u) updatesB.push(u)
        }
      }

      // Entregamos los updates al otro cliente en un orden aleatorio (y con duplicados)
      const deliveries: Array<{ key: number; target: Y.Doc; update: Uint8Array }> = []
      let k = 0
      for (const u of updatesA) {
        deliveries.push({ key: deliveryKeys[k++ % deliveryKeys.length], target: docB, update: u })
      }
      for (const u of updatesB) {
        deliveries.push({ key: deliveryKeys[k++ % deliveryKeys.length], target: docA, update: u })
      }
      deliveries.sort((x, y) => x.key - y.key)
      for (const d of deliveries) {
        Y.applyUpdate(d.target, d.update)
        // reentrega duplicada: debe ser idempotente
        Y.applyUpdate(d.target, d.update)
      }

      // 1) Mismo contenido
      const textA = docA.getText('content').toString()
      const textB = docB.getText('content').toString()
      assert.equal(textA, textB)

      // 2) Mismo estado CRDT (state vector + delete set)
      assert.ok(
        Y.equalSnapshots(Y.snapshot(docA), Y.snapshot(docB)),
        'los snapshots de ambos clientes deben ser iguales'
      )

      // 3) Un tercer cliente que carga el estado completo ve lo mismo
      const docC = new Y.Doc()
      Y.applyUpdate(docC, Y.encodeStateAsUpdate(docA))
      assert.equal(docC.getText('content').toString(), textB)

      docA.destroy()
      docB.destroy()
      docC.destroy()
    }),
    { numRuns: 30 }
  )
})

test('el update completo es determinista e idempotente', () => {
  fc.assert(
    fc.property(
      fc.array(opArb, { minLength: 100, maxLength: 100 }),
      (ops) => {
        const doc = new Y.Doc()
        for (const op of ops) applyLocalOp(doc, op)

        const full = Y.encodeStateAsUpdate(doc)
        const restored = new Y.Doc()
        Y.applyUpdate(restored, full)
        Y.applyUpdate(restored, full) // idempotente

        assert.equal(
          restored.getText('content').toString(),
          doc.getText('content').toString()
        )
        assert.ok(Y.equalSnapshots(Y.snapshot(doc), Y.snapshot(restored)))

        doc.destroy()
        restored.destroy()
      }
    ),
    { numRuns: 20 }
  )
})
