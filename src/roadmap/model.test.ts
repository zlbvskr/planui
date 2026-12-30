import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { exportJSON, restoreJSON } from '../backup/json'
import { PlannerCommands } from '../data/commands'
import { PlannerDatabase } from '../data/database'
import { PlannerRepository } from '../data/repository'
import { buildMissionGraph } from '../domain/mission-graph'
import { isLocalDatasetDefaultOrEmpty } from '../sync/first-signin'
import { loadNavState, resolveNavRoute } from '../ui/navigation-state'
import { buildRoadmapMindmap, computeLodThresholds, resolveSemanticDetailLevel } from './mindmap-layout'
import { boardFolders, buildRoadmap, deadlineGap, isProjectPaused, NO_FOLDER, resolveRoadmapStatus } from './model'

const today = '2026-12-29'

async function setup(t: test.TestContext) {
  const db = new PlannerDatabase('roadmap-' + crypto.randomUUID())
  t.after(() => db.delete())
  const commands = new PlannerCommands(db)
  await commands.initialize('UTC')
  const repository = new PlannerRepository(db)
  const sphereId = (await repository.all('spheres'))[0]!.id
  const goal = { sphereId, startDate: today, deadline: '2027-01-23' }
  async function roadmap(filter: 'active' | 'completed' | 'all' = 'active', folder = '') {
    const data = await repository.snapshot()
    return buildRoadmap(data, buildMissionGraph(data, today), today, folder, filter)
  }
  return { db, commands, repository, goal, roadmap }
}

test('Old goal and project routes open the roadmap, and saved balance opens the balance tab', () => {
  const oldState = (strategyView: string) => loadNavState({
    getItem: () => JSON.stringify({ activeTab: 'strategy', strategyView, projectsLocation: { kind: 'folders', id: 'old' } }),
    setItem: () => {},
  })
  const goals = oldState('goals')
  assert.equal(goals.activeTab, 'roadmap')
  assert.equal(goals.projectsLocation.kind, 'root')
  assert.equal(oldState('balance').activeTab, 'balance')
  assert.equal(resolveNavRoute('#/strategy', oldState('balance')).activeTab, 'balance')
  assert.equal(resolveNavRoute('#/goals', oldState('balance')).activeTab, 'roadmap')
  assert.equal(resolveNavRoute('#/projects', oldState('balance')).activeTab, 'roadmap')
})

test('Initialized database creates synced sphere folders and still counts as default/empty', async t => {
  const { repository, commands } = await setup(t)
  const data = await repository.snapshot()
  assert.equal(data.folders.length, data.spheres.length)
  assert.ok(isLocalDatasetDefaultOrEmpty(data))
  for (const sphere of data.spheres) {
    const folder = data.folders.find(f => f.sphereId === sphere.id)
    assert.ok(folder)
    assert.equal(folder.title, sphere.name)
    assert.equal(folder.color, sphere.color)
    assert.equal(folder.order, sphere.order)
  }
  // Idempotent no-op when already synced
  assert.equal(await commands.syncSphereFolders(), false)
})

test('Sphere and folder mutations stay bidirectionally synchronized', async t => {
  const { commands, repository } = await setup(t)
  const newSphere = await commands.create('spheres', { name: 'Health Lab', color: '#7FB0B0', order: 99 })
  let data = await repository.snapshot()
  const linked = data.folders.find(f => f.sphereId === newSphere.id)
  assert.ok(linked)
  assert.equal(linked.title, 'Health Lab')

  await commands.edit('spheres', newSphere.id, { name: 'Vitality', color: '#8FB89A' })
  data = await repository.snapshot()
  assert.equal(data.folders.find(f => f.id === linked.id)?.title, 'Vitality')
  assert.equal(data.folders.find(f => f.id === linked.id)?.color, '#8FB89A')

  await commands.edit('folders', linked.id, { title: 'Energy', color: '#C4B48A' })
  data = await repository.snapshot()
  assert.equal(data.spheres.find(s => s.id === newSphere.id)?.name, 'Energy')
  assert.equal(data.spheres.find(s => s.id === newSphere.id)?.color, '#C4B48A')

  const activeIds = data.spheres.filter(s => !s.archivedAt).sort((a, b) => a.order - b.order).map(s => s.id)
  const reversed = [...activeIds].reverse()
  await commands.reorderSpheres(reversed)
  data = await repository.snapshot()
  assert.equal(data.folders.find(f => f.sphereId === reversed[0])?.order, 0)
  assert.equal(data.folders.find(f => f.sphereId === reversed.at(-1))?.order, reversed.length - 1)
})

test('Roadmap groups by folders without duplicating projects, excludes projectless tasks, and fixes frozen status', async t => {
  const { commands, repository, goal } = await setup(t)
  const data0 = await repository.snapshot()
  const sphereA = data0.spheres[0]!
  const folderA = data0.folders.find(f => f.sphereId === sphereA.id)!
  await commands.assessBalance(sphereA.id, 8, 'Wake up rested every morning')

  const p1 = await commands.create('projects', { title: 'Active A', folderId: folderA.id })
  const p2 = await commands.create('projects', { title: 'Frozen B', folderId: folderA.id, lifecycle: 'frozen' })
  const pDone = await commands.create('projects', { title: 'Done C', folderId: folderA.id, lifecycle: 'completed' })
  const archived = await commands.create('projects', { title: 'Archive', lifecycle: 'archived' })
  const pUnfiled = await commands.create('projects', { title: 'Unfiled D' })
  await commands.createTask({ title: 'Buy milk' }) // standalone projectless task -> excluded from roadmap

  const g1 = await commands.create('goals', { ...goal, title: 'Goal 1', linkedProjectIds: [p1.id, pDone.id] })
  await commands.create('goals', { ...goal, title: 'Goal 2', linkedProjectIds: [p1.id] })

  const data = await repository.snapshot()
  const graph = buildMissionGraph(data, today)
  const active = buildRoadmap(data, graph, today, '', 'active')

  // Projectless task excluded
  assert.equal(active.tasks.length, 0)

  // Each project appears exactly once inside its folder group
  const groupA = active.allFolders.find(group => group.id === folderA.id)!
  assert.equal(groupA.score, 8)
  assert.equal(groupA.tenDescription, 'Wake up rested every morning')
  assert.deepEqual(groupA.projects.map(p => p.id).sort(), [p1.id, p2.id].sort())
  assert.equal(active.allFolders.find(group => group.id === NO_FOLDER)?.projects[0]?.id, pUnfiled.id)

  // Strict active filter hides completed project even inside active goal children
  assert.deepEqual(active.nodes.get(g1.id)?.children.map(c => c.id), [p1.id])

  // Frozen project reports 'frozen' rather than 'blocked' and has no self-blocker
  const frozenStatus = resolveRoadmapStatus(active.nodes.get(p2.id)!)
  assert.equal(frozenStatus.tone, 'frozen')
  assert.equal(frozenStatus.blockers.length, 0)

  // Completed filter shows Done C cleanly
  const completed = buildRoadmap(data, graph, today, folderA.id, 'completed')
  assert.deepEqual(completed.projects.map(p => p.id), [pDone.id])
  assert.equal(isProjectPaused(completed.nodes.get(archived.id)!), false)
})

test('Boards keep related work together and sort paused cards last without changing the model', async t => {
  const { commands, repository, roadmap } = await setup(t)
  const [first, second] = await repository.all('folders')
  const folderId = second!.id
  await commands.create('projects', { title: 'Someday', folderId: first!.id, lifecycle: 'frozen' })
  const frozen = await commands.create('projects', { title: 'Paused', folderId, lifecycle: 'frozen' })
  const active = await commands.create('projects', { title: 'Prepare', folderId })
  const blocked = await commands.create('projects', {
    title: 'Publish', folderId, lifecycle: 'queued', dependsOnProjectIds: [active.id],
  })
  const stage = await commands.create('stages', { title: 'Draft', projectId: active.id })
  const nested = await commands.createTask({ title: 'Write', projectId: active.id, stageId: stage.id })
  const direct = await commands.createTask({ title: 'Review', projectId: active.id })
  const model = await roadmap()
  const group = model.allFolders.find(group => group.id === folderId)!
  const original = group.projects.map(project => project.id)
  const folders = boardFolders(model.allFolders)
  assert.deepEqual(folders.slice(0, 2).map(folder => folder.id), [folderId, first!.id])
  const cards = folders[0]!.projects
  assert.equal(cards[0]!.id, active.id)
  assert.deepEqual(cards.filter(isProjectPaused).map(card => card.id), original.filter(id => id !== active.id))
  assert.ok(isProjectPaused(model.nodes.get(frozen.id)!))
  assert.ok(isProjectPaused(model.nodes.get(blocked.id)!))
  assert.ok(cards[0]!.children.some(child => child.id === direct.id))
  assert.equal(cards[0]!.children.find(child => child.id === stage.id)?.children[0]?.id, nested.id)
  assert.deepEqual(group.projects.map(project => project.id), original)
})

test('Left-to-right mindmap keeps monotonic X order, shows 10/10 outcomes, unfolds with semantic zoom, and never overlaps', async t => {
  const { commands, repository, goal } = await setup(t)
  const snap0 = await repository.snapshot()
  const sphere = snap0.spheres[0]!
  const folder = snap0.folders.find(f => f.sphereId === sphere.id)!
  await commands.assessBalance(sphere.id, 7, 'Calm daily rhythm and clean focus')

  const source = await commands.create('projects', { title: 'Design', folderId: folder.id })
  const stage1 = await commands.create('stages', { projectId: source.id, title: 'Wireframes' })
  const stage2 = await commands.create('stages', { projectId: source.id, title: 'Polish', dependsOnStageIds: [stage1.id] })
  const task1 = await commands.createTask({ projectId: source.id, stageId: stage1.id, title: 'Sketch flow' })
  await commands.createTask({ projectId: source.id, stageId: stage2.id, title: 'Tune contrast' })
  const blocked = await commands.create('projects', {
    title: 'Release', folderId: folder.id, lifecycle: 'queued', dependsOnProjectIds: [source.id],
  })
  const pausedTask = await commands.createTask({ projectId: blocked.id, title: 'Deploy' })
  const linkedGoal = await commands.create('goals', { ...goal, title: 'Ship Product', linkedProjectIds: [source.id, blocked.id] })

  const data = await repository.snapshot()
  const graph = buildMissionGraph(data, today)
  const model = buildRoadmap(data, graph, today, '', 'active')

  for (const detailLevel of [0, 1, 2] as const) {
    const layout = buildRoadmapMindmap(model, graph, {
      detailLevel,
      expanded: new Set(),
      collapsed: new Set(),
      showEmptySectors: false,
      rootTitle: 'Life Map',
    })

    // Semantic zoom visibility
    assert.equal(layout.nodes.has(stage1.id), detailLevel >= 1)
    assert.equal(layout.nodes.has(task1.id), detailLevel >= 2)
    assert.equal(layout.nodes.has(pausedTask.id), false)
    assert.ok(layout.nodes.get(blocked.id)!.height < layout.nodes.get(source.id)!.height)

    // 10/10 outcome node exists on right end of sector
    const vision = layout.nodes.get(`vision:${folder.id}`)
    assert.ok(vision)
    assert.equal(vision.title, 'Calm daily rhythm and clean focus')
    const goalBox = layout.nodes.get(linkedGoal.id)!
    assert.ok(goalBox.x + goalBox.width <= vision.x)

    // Strict left-to-right flow for every non-cross edge
    for (const edge of layout.edges) {
      if (edge.kind === 'cross') continue
      const from = layout.nodes.get(edge.from)!
      const to = layout.nodes.get(edge.to)!
      assert.ok(
        from.x + from.width <= to.x,
        `Expected L->R edge ${edge.kind} ${edge.from} (${from.x + from.width}) <= ${edge.to} (${to.x}) at LOD ${detailLevel}`,
      )
    }

    // Zero pairwise overlaps
    for (let i = 0; i < layout.nodeList.length; i++) {
      const a = layout.nodeList[i]!
      for (let j = i + 1; j < layout.nodeList.length; j++) {
        const b = layout.nodeList[j]!
        const separated =
          a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y
        assert.ok(separated, `Overlap between ${a.id} and ${b.id} at LOD ${detailLevel}`)
      }
    }

    // Sector lanes exist and expanded project clusters fully enclose their nodes
    assert.ok(layout.sectorLanes.some(lane => lane.sectorId === folder.id))
    const sourceCluster = layout.projectClusters.find(c => c.projectId === source.id)!
    assert.ok(sourceCluster)
    assert.equal(sourceCluster.expanded, detailLevel >= 1)
    const sourceBox = layout.nodes.get(source.id)!
    assert.ok(sourceBox.x >= sourceCluster.x && sourceBox.x + sourceBox.width <= sourceCluster.x + sourceCluster.width)
    assert.ok(sourceBox.y >= sourceCluster.y && sourceBox.y + sourceBox.height <= sourceCluster.y + sourceCluster.height)
    if (detailLevel >= 1) {
      const s1Box = layout.nodes.get(stage1.id)!
      assert.ok(s1Box.x >= sourceCluster.x && s1Box.x + s1Box.width <= sourceCluster.x + sourceCluster.width)
      assert.ok(s1Box.y >= sourceCluster.y && s1Box.y + s1Box.height <= sourceCluster.y + sourceCluster.height)
    }
    if (detailLevel >= 2) {
      const t1Box = layout.nodes.get(task1.id)!
      assert.ok(t1Box.x >= sourceCluster.x && t1Box.x + t1Box.width <= sourceCluster.x + sourceCluster.width)
      assert.ok(t1Box.y >= sourceCluster.y && t1Box.y + t1Box.height <= sourceCluster.y + sourceCluster.height)
    }
  }

  // Miro cascading size hierarchy: root -> folder -> project -> goal -> stage -> task
  const lod2 = buildRoadmapMindmap(model, graph, {
    detailLevel: 2, expanded: new Set(), collapsed: new Set(), showEmptySectors: false, rootTitle: 'Life Map',
  })
  const rootBox = lod2.nodes.get('root')!
  const folderBox = lod2.nodes.get(`folder:${folder.id}`)!
  const projectBox = lod2.nodes.get(source.id)!
  const goalBox = lod2.nodes.get(linkedGoal.id)!
  const stageBox = lod2.nodes.get(stage1.id)!
  const taskBox = lod2.nodes.get(task1.id)!
  assert.ok(
    rootBox.height > folderBox.height &&
    folderBox.height > projectBox.height &&
    projectBox.height > goalBox.height &&
    goalBox.height > stageBox.height &&
    stageBox.height > taskBox.height,
    'Expected cascading Miro heights: root > folder > project > goal > stage > task',
  )
  assert.ok(
    folderBox.width > projectBox.width &&
    projectBox.width > goalBox.width &&
    goalBox.width > stageBox.width &&
    stageBox.width > taskBox.width,
    'Expected cascading Miro widths: folder > project > goal > stage > task',
  )

  // Card dimensions stay constant across all LOD levels so zooming never causes card-size jumps.
  const lod0 = buildRoadmapMindmap(model, graph, {
    detailLevel: 0, expanded: new Set(), collapsed: new Set(), showEmptySectors: false, rootTitle: 'Life Map',
  })
  const lod1 = buildRoadmapMindmap(model, graph, {
    detailLevel: 1, expanded: new Set(), collapsed: new Set(), showEmptySectors: false, rootTitle: 'Life Map',
  })
  for (const id of [source.id, linkedGoal.id, `folder:${folder.id}`, `vision:${folder.id}`]) {
    const a = lod0.nodes.get(id)!
    const b = lod1.nodes.get(id)!
    const c = lod2.nodes.get(id)!
    assert.deepEqual({ w: a.width, h: a.height }, { w: b.width, h: b.height }, `Width/height changed for ${id} at LOD 1`)
    assert.deepEqual({ w: a.width, h: a.height }, { w: c.width, h: c.height }, `Width/height changed for ${id} at LOD 2`)
  }
})

test('Semantic zoom thresholds adapt to fit scale so detail unfolds earlier on mobile and desktop with hysteresis', () => {
  const fullMobile = computeLodThresholds(0.16)
  assert.ok(fullMobile.lod1Enter >= 0.21 && fullMobile.lod1Enter <= 0.25)
  assert.ok(fullMobile.lod2Enter >= 0.31 && fullMobile.lod2Enter <= 0.43)
  assert.equal(resolveSemanticDetailLevel(0, fullMobile.lod1Enter + 0.01, 0.16), 1)
  assert.equal(resolveSemanticDetailLevel(1, fullMobile.lod2Enter + 0.01, 0.16), 2)

  const mobile = computeLodThresholds(0.26)
  assert.ok(mobile.lod1Enter >= 0.34 && mobile.lod1Enter <= 0.37)
  assert.ok(mobile.lod2Enter >= 0.49 && mobile.lod2Enter <= 0.53)
  assert.equal(resolveSemanticDetailLevel(0, mobile.lod1Enter + 0.01, 0.26), 1)
  assert.equal(resolveSemanticDetailLevel(1, mobile.lod2Enter + 0.01, 0.26), 2)
  // Hysteresis prevents bouncing right at threshold boundaries
  assert.equal(resolveSemanticDetailLevel(1, (mobile.lod1Enter + mobile.lod1Exit) / 2, 0.26), 1)
  assert.equal(resolveSemanticDetailLevel(2, (mobile.lod2Enter + mobile.lod2Exit) / 2, 0.26), 2)
  assert.equal(resolveSemanticDetailLevel(1, mobile.lod1Exit - 0.01, 0.26), 0)

  const desktop = computeLodThresholds(0.5)
  assert.ok(desktop.lod1Enter > 0.65 && desktop.lod1Enter <= 0.72)
  assert.ok(desktop.lod2Enter > 0.94 && desktop.lod2Enter <= 1.06)
  assert.equal(resolveSemanticDetailLevel(0, desktop.lod1Enter + 0.01, 0.5), 1)
  assert.equal(resolveSemanticDetailLevel(1, desktop.lod2Enter + 0.01, 0.5), 2)
})

test('Backup and restore preserve legacy progress sources, explicit links and an empty selection', async t => {
  const { db, commands, goal } = await setup(t)
  const target = await setup(t)
  const primary = await commands.create('projects', {
    title: 'First', progressMode: 'measure', measure: { kind: 'numeric', unit: 'pcs', current: 3, target: 4 },
  })
  const other = await commands.create('projects', { title: 'Second' })
  const legacy = await commands.create('goals', { ...goal, title: 'Legacy', projectId: primary.id })
  const shared = await commands.create('goals', { ...goal, title: 'Shared', projectId: primary.id })
  await commands.linkGoalProject(shared.id, other.id)
  const detached = await commands.create('goals', { ...goal, title: 'Detached', linkedProjectIds: [] })
  await restoreJSON(target.db, await exportJSON(db), 'replace-all-data')
  const map = await target.roadmap()
  assert.equal(map.nodes.get(legacy.id)?.children[0]?.id, primary.id)
  assert.equal(map.nodes.get(legacy.id)?.progress, 0.75)
  assert.equal(map.nodes.get(shared.id)?.progress, 0.75)
  assert.equal(map.nodes.get(shared.id)?.children.length, 2)
  assert.deepEqual(map.nodes.get(detached.id)?.goal?.goal.linkedProjectIds, [])
})

test('Multiple goals can share projects without changing financial or folder progress', async t => {
  const { commands, goal, roadmap } = await setup(t)
  const folder = await commands.create('folders', { title: 'Product', color: '#6633FF' })
  const design = await commands.create('projects', { title: 'Design', folderId: folder.id })
  const release = await commands.create('projects', { title: 'Release', folderId: folder.id, deadline: '2027-01-26' })
  const legacy = await commands.create('goals', { ...goal, title: 'Product', folderId: folder.id })
  const finance = await commands.create('goals', {
    ...goal, title: 'Budget', finance: { currentAmount: 250, targetAmount: 1000, currency: 'UAH' },
  })
  const first = await commands.createTask({ title: 'Prototype', projectId: design.id })
  await commands.createTask({ title: 'Publish', projectId: release.id })
  await commands.completeTask(first.id)
  await Promise.all([commands.linkGoalProject(finance.id, design.id), commands.linkGoalProject(finance.id, release.id)])
  await commands.linkGoalProject(finance.id, design.id)
  const map = await roadmap()
  assert.deepEqual(new Set(map.nodes.get(legacy.id)?.children.map(node => node.id)), new Set([design.id, release.id]))
  assert.equal(map.nodes.get(legacy.id)?.progress, 0.5)
  assert.equal(map.nodes.get(finance.id)?.progress, 0.25)
  assert.equal(map.nodes.get(finance.id)?.children.length, 2)
  assert.equal(deadlineGap(map.nodes.get(finance.id), map.nodes.get(release.id)!), 3)
  assert.equal(map.standalone.length, 0)
  await commands.saveGoal(legacy.id, { linkedProjectIds: [] })
  assert.equal((await roadmap()).nodes.get(legacy.id)?.children.length, 0)
  assert.equal((await roadmap()).nodes.get(legacy.id)?.progress, 0.5)
})

test('The next action skips booked and blocked tasks, and project removal can be undone', async t => {
  const { commands, goal, roadmap } = await setup(t)
  const project = await commands.create('projects', { title: 'App' })
  const other = await commands.create('projects', { title: 'Documentation' })
  const target = await commands.create('goals', { ...goal, title: 'Launch', linkedProjectIds: [project.id, other.id] })
  const stage = await commands.create('stages', { projectId: project.id, title: 'Build' })
  const blockedStage = await commands.create('stages', { projectId: project.id, title: 'Test', dependsOnStageIds: [stage.id] })
  const booked = await commands.createTask({ projectId: project.id, stageId: stage.id, title: 'Booked', order: 0 })
  const next = await commands.createTask({ projectId: project.id, stageId: stage.id, title: 'Next', order: 1 })
  const blocked = await commands.createTask({ projectId: project.id, stageId: blockedStage.id, title: 'Blocked' })
  await commands.scheduleTask(booked.id, {
    startInstant: today + 'T08:00:00Z', endInstant: today + 'T09:00:00Z', timeZone: 'UTC',
  })
  const map = await roadmap()
  assert.equal(map.nodes.get(target.id)?.nextTask?.id, next.id)
  assert.equal(map.nodes.get(stage.id)?.nextTask?.id, next.id)
  assert.equal(map.nodes.get(blocked.id)?.nextTask, undefined)
  assert.equal(map.nodes.get(blockedStage.id)?.state.state, 'locked')
  const { records } = await commands.deleteProjectContent('projects', project.id, 'delete-content')
  assert.deepEqual((await roadmap()).nodes.get(target.id)?.goal?.goal.linkedProjectIds, [other.id])
  await commands.restoreRecords(records)
  assert.equal((await roadmap()).nodes.get(target.id)?.nextTask?.id, next.id)
  await commands.completeGoal(target.id)
  assert.equal((await roadmap()).roots.length, 0)
  assert.equal((await roadmap('completed')).roots[0]?.id, target.id)
})
