import { appendAuditEventInTransaction } from "../audit/audit-writer.js";
import { hashLevelCatalogValue, levelCatalogStorageId } from "./level-catalog-integrity.js";
import type { AlignmentFirestore } from "./level-catalog-pdf-alignment.js";
import {
  catalogueContentHash,
  levelCatalogAuditDraft,
  catalogueCorrelationId,
  requirementDocument,
} from "./level-editor-service.js";

/**
 * One-off (2026-12-11): undo the kids part of the 2026-10-03 PDF alignment. Kids 7-10 belts get
 * their 7th and 8th stripes back, cloned from the stored 6th stripe (name, criteria, colours and
 * techniques as edited since), under the original keys so old assessments reattach. Every sequence
 * is renumbered 1..n so the engine's `sequence + 1` still finds the next level. Nobody moves: a
 * member on the 6th stripe now needs the 7th and 8th before the next belt. Rerunning after success
 * plans nothing.
 */
type Data = Record<string, unknown>;
type Write = Readonly<{ path: string; data: Data }>;

export type KidsStripesPlan = Readonly<{
  status: "ready" | "blocked" | "already-restored";
  academyId: string;
  generatedAt: string;
  systemId: string;
  expectedUpdatedAt: string;
  requirementCreates: readonly Write[];
  definitionWrites: readonly Write[];
  createdStripes: number;
  blockers: readonly string[];
  system: Data;
  contentHash: string;
  summary: readonly string[];
}>;

export type KidsStripesResult = Readonly<{
  createdStripes: number;
  createdRequirements: number;
  renumbered: number;
}>;

const kidsBeltMarker = "7-8 and 8-10";
const restored = [
  { n: 7, ordinal: "7th" },
  { n: 8, ordinal: "8th" },
] as const;
// Firestore's batch limit; the definitions must land in one batch so sequences never duplicate.
const maxBatch = 500;

function normalized(name: unknown): string {
  return String(name ?? "")
    .trim()
    .replace(/\s+/gu, " ")
    .toLowerCase();
}

function sequenceOf(data: Data): number {
  return typeof data.sequence === "number" ? data.sequence : 0;
}

export async function planKidsStripesRestore(
  firestore: AlignmentFirestore,
  { academyId, generatedAt }: { academyId: string; generatedAt: string },
): Promise<KidsStripesPlan> {
  const base = `academies/${academyId}`;
  const state = await firestore.runTransaction((transaction) =>
    transaction.get(firestore.doc(`${base}/levelCatalogState/active`)),
  );
  const systemId = String(state.data()?.activeSystemId ?? "");
  if (systemId.length === 0) throw new Error("No active level system.");
  const [systemSnapshot, definitionsSnapshot, requirementsSnapshot] = await Promise.all([
    firestore.runTransaction((transaction) =>
      transaction.get(firestore.doc(`${base}/levelSystems/${systemId}`)),
    ),
    firestore.collection(`${base}/levelDefinitions`).where("systemId", "==", systemId).get(),
    firestore.collection(`${base}/levelRequirements`).where("systemId", "==", systemId).get(),
  ]);
  const source = systemSnapshot.data();
  if (!systemSnapshot.exists || source === undefined || source.academyId !== academyId) {
    throw new Error("Active level system is missing.");
  }
  const definitions = definitionsSnapshot.docs
    .filter((document) => document.data().academyId === academyId)
    .map((document) => ({ id: document.id, data: document.data() }))
    .sort((left, right) => sequenceOf(left.data) - sequenceOf(right.data));
  const requirements = requirementsSnapshot.docs
    .filter((document) => document.data().academyId === academyId)
    .map((document) => ({ id: document.id, data: document.data() }));
  const existingKeys = new Set(definitions.map((d) => String(d.data.definitionKey)));

  const blockers: string[] = [];
  const summary: string[] = [];
  /** New stripes to insert right after the definition with this key. */
  const insertAfter = new Map<string, { id: string; data: Data }[]>();
  const requirementCreates: Write[] = [];

  const kidsBelts = definitions.filter(
    (d) => d.data.kind !== "stripe" && normalized(d.data.name).includes(kidsBeltMarker),
  );
  if (kidsBelts.length === 0) blockers.push(`No belt name contains "${kidsBeltMarker}".`);
  for (const belt of kidsBelts) {
    const beltName = String(belt.data.name);
    const stripes = definitions.filter(
      (d) => d.data.kind === "stripe" && d.data.parentDefinitionKey === belt.data.definitionKey,
    );
    if (stripes.length === 8) {
      summary.push(`${beltName}: already has 8 stripes`);
      continue;
    }
    if (stripes.length !== 6) {
      blockers.push(`${beltName} has ${stripes.length} stripes, expected 6 or 8.`);
      continue;
    }
    const sixth = stripes[5]!;
    const sixthKey = String(sixth.data.definitionKey);
    const sixthName = String(sixth.data.name);
    if (!/6th/iu.test(sixthKey) || !/6th/iu.test(sixthName)) {
      blockers.push(`${sixthName} (${sixthKey}) is not recognisably the 6th stripe.`);
      continue;
    }
    const sixthRequirements = requirements.filter((r) => String(r.data.definitionKey) === sixthKey);
    const clones = restored.map(({ n, ordinal }) => {
      const key = sixthKey.replace(/6th/iu, ordinal);
      if (existingKeys.has(key)) blockers.push(`Stripe key already exists: ${key}.`);
      const data: Data = {
        ...sixth.data,
        definitionKey: key,
        name: sixthName.replace(/6th/iu, ordinal),
        stripeNumber: typeof sixth.data.stripeNumber === "number" ? n : null,
      };
      for (const requirement of sixthRequirements) {
        const skillKey = String(requirement.data.skillKey);
        const id = levelCatalogStorageId(systemId, `${key}__${skillKey}`);
        requirementCreates.push({
          path: `${base}/levelRequirements/${id}`,
          data: requirementDocument(
            academyId,
            systemId,
            key,
            skillKey,
            Number(requirement.data.minimumRating),
            requirement.data,
          ),
        });
      }
      summary.push(
        `Restored stripe: ${String(data.name)} (${sixthRequirements.length} techniques)`,
      );
      return { id: levelCatalogStorageId(systemId, key), data };
    });
    insertAfter.set(sixthKey, clones);
  }

  const ordered = definitions.flatMap((d) => [
    d,
    ...(insertAfter.get(String(d.data.definitionKey)) ?? []),
  ]);
  const definitionWrites: Write[] = [];
  const finalDefinitions = ordered.map((definition, index) => {
    const next: Data = { ...definition.data, sequence: index + 1 };
    const isNew = !existingKeys.has(String(definition.data.definitionKey));
    if (isNew || hashLevelCatalogValue(next) !== hashLevelCatalogValue(definition.data)) {
      definitionWrites.push({ path: `${base}/levelDefinitions/${definition.id}`, data: next });
    }
    return { id: definition.id, data: next };
  });
  if (definitionWrites.length > maxBatch) {
    blockers.push(`${definitionWrites.length} definition writes exceed one batch (${maxBatch}).`);
  }
  if (requirementCreates.length > maxBatch) {
    blockers.push(
      `${requirementCreates.length} requirement writes exceed one batch (${maxBatch}).`,
    );
  }
  const finalRequirements = [
    ...requirements,
    ...requirementCreates.map((write) => ({ id: write.path.split("/").at(-1)!, data: write.data })),
  ];
  for (const blocker of blockers) summary.push(`BLOCKER: ${blocker}`);

  const kinds = finalDefinitions.map((definition) => definition.data.kind);
  const system: Data = {
    ...source,
    counts: {
      definitions: finalDefinitions.length,
      belts: kinds.filter((kind) => kind !== "stripe").length,
      stripes: kinds.filter((kind) => kind === "stripe").length,
    },
    updatedAt: generatedAt,
  };
  const contentHash = catalogueContentHash(systemId, system, finalDefinitions, finalRequirements);
  system.contentHash = contentHash;
  system.sourceHash = contentHash;

  const systemCurrent =
    source.contentHash === contentHash &&
    hashLevelCatalogValue(source.counts ?? null) === hashLevelCatalogValue(system.counts);
  const nothing = requirementCreates.length === 0 && definitionWrites.length === 0 && systemCurrent;
  summary.push(
    `Definitions written: ${definitionWrites.length}; requirements created: ${requirementCreates.length}`,
  );
  if (!systemCurrent) summary.push("System document: counts and contentHash refreshed");
  return {
    status: blockers.length > 0 ? "blocked" : nothing ? "already-restored" : "ready",
    academyId,
    generatedAt,
    systemId,
    expectedUpdatedAt: String(source.updatedAt ?? "never"),
    requirementCreates,
    definitionWrites,
    createdStripes: ordered.length - definitions.length,
    blockers,
    system,
    contentHash,
    summary,
  };
}

export function expectedKidsStripesConfirmation(plan: KidsStripesPlan): string {
  const pinned = hashLevelCatalogValue({
    contentHash: plan.contentHash,
    definitions: plan.definitionWrites.map((write) => write.path),
  });
  return `STRIPES-${plan.academyId}-${plan.systemId}-${pinned.slice(0, 12)}`;
}

export async function applyKidsStripesRestore(
  firestore: AlignmentFirestore,
  plan: KidsStripesPlan,
  { actorId, confirmation }: { actorId: string; confirmation: string },
): Promise<KidsStripesResult> {
  if (confirmation !== expectedKidsStripesConfirmation(plan)) {
    throw new Error("The exact dry-run confirmation is required.");
  }
  if (plan.status === "already-restored") {
    return { createdStripes: 0, createdRequirements: 0, renumbered: 0 };
  }
  if (plan.status !== "ready") throw new Error("The plan is blocked; nothing was written.");
  const base = `academies/${plan.academyId}`;
  const systemRef = firestore.doc(`${base}/levelSystems/${plan.systemId}`);
  const fresh = await planKidsStripesRestore(firestore, {
    academyId: plan.academyId,
    generatedAt: plan.generatedAt,
  });
  if (
    fresh.expectedUpdatedAt !== plan.expectedUpdatedAt ||
    fresh.status !== "ready" ||
    expectedKidsStripesConfirmation(fresh) !== confirmation
  ) {
    throw new Error("The belt catalogue changed since the dry run.");
  }

  // Requirements first: orphans are harmless until their stripe exists.
  if (plan.requirementCreates.length > 0) {
    const batch = firestore.batch();
    for (const write of plan.requirementCreates) batch.set(firestore.doc(write.path), write.data);
    await batch.commit();
  }
  // New stripes and every renumbered sequence in one atomic batch.
  const batch = firestore.batch();
  for (const write of plan.definitionWrites) batch.set(firestore.doc(write.path), write.data);
  await batch.commit();

  const operationId = `kids-stripes-${plan.contentHash.slice(0, 12)}`;
  const audit = levelCatalogAuditDraft({
    academyId: plan.academyId,
    actorId,
    action: "level.catalog.published",
    targetRef: `${base}/levelSystems/${plan.systemId}`,
    purpose: "level-catalog-maintenance",
    correlationId: catalogueCorrelationId(
      "level.catalog.published",
      plan.academyId,
      plan.systemId,
      operationId,
    ),
  });
  await firestore.runTransaction(async (transaction) => {
    transaction.set(systemRef, { ...plan.system, updatedBy: actorId });
    appendAuditEventInTransaction(
      transaction,
      firestore.doc(`${base}/auditEvents/audit-${audit.correlationId}`),
      audit,
    );
  });
  return {
    createdStripes: plan.createdStripes,
    createdRequirements: plan.requirementCreates.length,
    renumbered: plan.definitionWrites.length - plan.createdStripes,
  };
}
