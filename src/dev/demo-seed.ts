import { Temporal } from '@js-temporal/polyfill'
import { commands, database } from '../data/client'
import { clearLocalDatabase } from '../data/local-reset'
import { deviceTimeZone, resolveLocal } from '../time/intervals'

const THEME_STORAGE_KEY = 'planui:ui.theme.v1'
const LOCAL_MODE_KEY = 'planui:auth.localMode.v1'

function shiftDate(base: Temporal.PlainDate, days: number): string {
  return base.add({ days }).toString()
}

export async function maybeSeedDevDemo(): Promise<void> {
  if (!import.meta.env.DEV || typeof window === 'undefined') return
  const params = new URLSearchParams(window.location.search)
  if (params.get('demo') !== '1') return

  window.localStorage.setItem(LOCAL_MODE_KEY, '1')

  const requestedTheme = params.get('theme')
  if (requestedTheme === 'light' || requestedTheme === 'dark') {
    window.localStorage.setItem(THEME_STORAGE_KEY, requestedTheme)
  }

  if (params.get('reset') === '1') {
    await clearLocalDatabase(database, { clearLocalStorage: false })
  }

  const [folderCount, projectCount, taskCount] = await Promise.all([
    database.entity('folders').count(),
    database.entity('projects').count(),
    database.entity('tasks').count(),
  ])

  if (folderCount > 0 || projectCount > 0 || taskCount > 0) {
    if (requestedTheme === 'light' || requestedTheme === 'dark') {
      await commands.initialize()
      await commands.updatePreferences({ theme: requestedTheme })
    }
    return
  }

  const zone = deviceTimeZone()
  const todayDate = Temporal.Now.plainDateISO(zone)
  const today = todayDate.toString()

  await commands.initialize(zone)
  await commands.updatePreferences({
    theme: requestedTheme === 'light' || requestedTheme === 'dark' ? requestedTheme : 'dark',
    weekStart: 'monday',
    timeFormat: '24h',
    currency: 'UAH',
  })

  const spheres = (await database.entity('spheres').orderBy('order').toArray()).filter(s => !s.archivedAt)
  const sphereScores = [8, 7, 6, 8, 7, 5, 8, 7, 6, 5, 6]
  const sphereTens = [
    'Сон 7.5–8 годин щодня, легке пробудження без будильника.',
    '3 тренування на тиждень і щоденні прогулянки без перевантаження.',
    'Спокійна концентрація, вечірній детокс від екранів після 22:00.',
    'Системний ріст у хмарній архітектурі й читання профільної літератури.',
    'Стабільний продукт PlanUI 2.0 із чистою архітектурою та надійним релізом.',
    'Фінансова подушка на 6 місяців і плановий бюджет оновлення техніки.',
    'Живі теплі зустрічі й спільні вікенди без робочих чатів.',
    'Коло однодумців і регулярні зустрічі раз на два тижні.',
    'Ергономічний тихий кабінет зі світлом CRI 95+ та порядком на столі.',
    'Вільний час для власних фото- та дизайн-експериментів.',
    'Відновлення без почуття провини та короткі подорожі кожного сезону.',
  ]
  const sphereNotes = [
    'Стабільний фокус на головному продукті без розпилення.',
    'Потрібно тримати вечірній ритм без екрана після 22:00.',
    'Бюджет на робоче обладнання наповнюється за планом.',
    'Щотижневе читання технічної літератури дає хорошу ясність.',
    'Запланований спільний вікенд поза містом.',
    'Варто виділити ще один тихий вечір на відновлення.',
  ]
  for (const [index, sphere] of spheres.entries()) {
    await commands.assessBalance(
      sphere.id,
      sphereScores[index % sphereScores.length]!,
      sphereTens[index % sphereTens.length] ?? `Орієнтир 10/10 для сфери «${sphere.name}»`,
      sphereNotes[index % sphereNotes.length],
    )
  }

  const allFolders = await database.entity('folders').toArray()
  const folderBySphereId = new Map(allFolders.filter(f => f.sphereId).map(f => [f.sphereId!, f]))
  const careerSphere = spheres[4] ?? spheres[0]!
  const homeSphere = spheres[8] ?? spheres[1] ?? spheres[0]!
  const learningSphere = spheres[3] ?? spheres[0]!
  const financeSphere = spheres[5] ?? spheres[2] ?? spheres[0]!
  const sleepSphere = spheres[0]!

  const workFolder = folderBySphereId.get(careerSphere.id) ?? await commands.create('folders', {
    title: careerSphere.name,
    color: careerSphere.color,
    sphereId: careerSphere.id,
    order: careerSphere.order,
  })
  const homeFolder = folderBySphereId.get(homeSphere.id) ?? await commands.create('folders', {
    title: homeSphere.name,
    color: homeSphere.color,
    sphereId: homeSphere.id,
    order: homeSphere.order,
  })
  const studyFolder = folderBySphereId.get(learningSphere.id) ?? await commands.create('folders', {
    title: learningSphere.name,
    color: learningSphere.color,
    sphereId: learningSphere.id,
    order: learningSphere.order,
  })
  await commands.edit('folders', workFolder.id, {
    measure: { kind: 'numeric', unit: 'релізів', current: 2, target: 4 },
    deadline: shiftDate(todayDate, 45),
  })
  await commands.edit('folders', studyFolder.id, {
    measure: { kind: 'numeric', unit: 'модулів', current: 3, target: 6 },
    deadline: shiftDate(todayDate, 60),
  })

  const planuiProject = await commands.create('projects', {
    title: 'Оновлення PlanUI 2.0 (OLED Bento)',
    folderId: workFolder.id,
    lifecycle: 'active',
    priority: 1,
    progressMode: 'tasks',
    startDate: shiftDate(todayDate, -10),
    deadline: shiftDate(todayDate, 14),
    order: 0,
  })
  const infraProject = await commands.create('projects', {
    title: 'Міграція серверної інфраструктури',
    folderId: workFolder.id,
    lifecycle: 'limited',
    priority: 1,
    progressMode: 'tasks',
    gateLabel: 'Макс. 2 активні місії паралельно',
    startDate: shiftDate(todayDate, -4),
    deadline: shiftDate(todayDate, 28),
    order: 1,
  })
  const roomProject = await commands.create('projects', {
    title: 'Оновлення робочого кабінету',
    folderId: homeFolder.id,
    lifecycle: 'active',
    priority: 2,
    progressMode: 'tasks',
    startDate: shiftDate(todayDate, -3),
    deadline: shiftDate(todayDate, 21),
    order: 2,
  })
  await commands.create('projects', {
    title: 'Сертифікація хмарної архітектури',
    folderId: studyFolder.id,
    lifecycle: 'queued',
    priority: 2,
    progressMode: 'tasks',
    dependsOnProjectIds: [infraProject.id],
    waitingOn: 'Після завершення міграції серверів',
    startDate: shiftDate(todayDate, 29),
    deadline: shiftDate(todayDate, 58),
    order: 3,
  })
  await commands.create('projects', {
    title: 'Домашня фотолабораторія',
    folderId: homeFolder.id,
    lifecycle: 'frozen',
    priority: 3,
    progressMode: 'none',
    blocker: 'Відкладено до ремонту балкона',
    order: 4,
  })
  const completedProject = await commands.create('projects', {
    title: 'Квартальний аудит підписок і сервісів',
    folderId: homeFolder.id,
    lifecycle: 'active',
    priority: 3,
    progressMode: 'tasks',
    order: 5,
  })

  const stageProto = await commands.create('stages', {
    title: 'Прототип і токени інтерфейсу',
    projectId: planuiProject.id,
    number: 1,
    executionMode: 'sequential',
    progressMode: 'tasks',
    deadline: shiftDate(todayDate, -2),
    order: 0,
  })
  const stageBento = await commands.create('stages', {
    title: 'Адаптивна триколонкова сітка Bento',
    projectId: planuiProject.id,
    number: 2,
    executionMode: 'parallel',
    progressMode: 'tasks',
    dependsOnStageIds: [stageProto.id],
    unlockAt: shiftDate(todayDate, -2),
    deadline: shiftDate(todayDate, 7),
    order: 1,
  })
  const stageRelease = await commands.create('stages', {
    title: 'Фінальна перевірка та реліз',
    projectId: planuiProject.id,
    number: 3,
    executionMode: 'sequential',
    progressMode: 'tasks',
    dependsOnStageIds: [stageBento.id],
    waitingOn: 'Після завершення етапу адаптивної сітки',
    deadline: shiftDate(todayDate, 14),
    order: 2,
  })
  const stageInfraDb = await commands.create('stages', {
    title: 'Перенесення локальних сховищ і реплік',
    projectId: infraProject.id,
    number: 1,
    executionMode: 'sequential',
    progressMode: 'tasks',
    deadline: shiftDate(todayDate, 18),
    order: 0,
  })
  const stageRoomLight = await commands.create('stages', {
    title: 'Освітлення та кабель-менеджмент',
    projectId: roomProject.id,
    number: 1,
    executionMode: 'parallel',
    progressMode: 'tasks',
    deadline: shiftDate(todayDate, 12),
    order: 0,
  })

  const doneStageTask = await commands.createTask({
    title: 'Затвердити монохромну OLED-палітру та ієрархію поверхонь',
    projectId: planuiProject.id,
    stageId: stageProto.id,
    isReady: false,
    defaultDurationMinutes: 45,
    order: 0,
  })
  await commands.completeTask(doneStageTask.id)
  await commands.completeStage(stageProto.id)

  const doneAuditTask = await commands.createTask({
    title: 'Перевірити всі активні річні підписки й залишити лише потрібні',
    projectId: completedProject.id,
    isReady: false,
    defaultDurationMinutes: 30,
    order: 0,
  })
  await commands.completeTask(doneAuditTask.id)
  await commands.edit('projects', completedProject.id, { lifecycle: 'completed' })

  const scheduledGridTask = await commands.createTask({
    title: 'Узгодити фінальну сітку десктопного інтерфейсу та перевірити контраст',
    projectId: planuiProject.id,
    stageId: stageBento.id,
    isReady: true,
    defaultDurationMinutes: 75,
    order: 0,
  })
  const tWithSubs = await commands.addSubtask(scheduledGridTask.id, 'Перевірити OLED #000000 та бордери 0.08')
  const tWithSubs2 = await commands.addSubtask(tWithSubs.id, 'Звірити світлу тему #F4F4F5 без тіньового шуму')
  const tWithSubs3 = await commands.addSubtask(tWithSubs2.id, 'Перевірити tabular-nums на всіх лічильниках')
  if (tWithSubs3.subtasks[0]) await commands.toggleSubtask(tWithSubs3.id, tWithSubs3.subtasks[0].id)
  if (tWithSubs3.subtasks[1]) await commands.toggleSubtask(tWithSubs3.id, tWithSubs3.subtasks[1].id)

  await commands.scheduleTask(scheduledGridTask.id, {
    startInstant: resolveLocal(today, '09:30', zone),
    endInstant: resolveLocal(today, '10:45', zone),
    timeZone: zone,
  })

  const scheduledSyncTask = await commands.createTask({
    title: 'Код-рев’ю синхронізації Dexie та перевірка offline-кешу Service Worker',
    isReady: true,
    defaultDurationMinutes: 60,
    context: 'Робота',
    order: 1,
  })
  await commands.scheduleTask(scheduledSyncTask.id, {
    startInstant: resolveLocal(today, '11:30', zone),
    endInstant: resolveLocal(today, '12:30', zone),
    timeZone: zone,
  })

  const scheduledRoomTask = await commands.createTask({
    title: 'Замовити кронштейн для монітора та прихований кабель-канал 120 см',
    projectId: roomProject.id,
    stageId: stageRoomLight.id,
    isReady: true,
    defaultDurationMinutes: 45,
    order: 2,
  })
  await commands.scheduleTask(scheduledRoomTask.id, {
    startInstant: resolveLocal(today, '15:00', zone),
    endInstant: resolveLocal(today, '15:45', zone),
    timeZone: zone,
  })

  const readyA11yTask = await commands.createTask({
    title: 'Перевірити клавіатурну навігацію Ctrl+K, Tab та Escape у всіх діалогах',
    projectId: planuiProject.id,
    stageId: stageBento.id,
    isReady: true,
    defaultDurationMinutes: 45,
    stepSize: 'normal',
    order: 3,
  })
  await commands.createTask({
    title: 'Створити повний JSON-бекап і перевірити зворотну сумісність бази',
    isReady: true,
    defaultDurationMinutes: 30,
    stepSize: 'quick',
    order: 4,
  })
  await commands.createTask({
    title: 'Налаштувати автобекап Docker-томів у нічне вікно обслуговування',
    projectId: infraProject.id,
    stageId: stageInfraDb.id,
    isReady: true,
    defaultDurationMinutes: 60,
    stepSize: 'deep',
    order: 5,
  })
  await commands.createTask({
    title: 'Підібрати лінійний світильник без мерехтіння з CRI >= 95 над столом',
    projectId: roomProject.id,
    stageId: stageRoomLight.id,
    isReady: true,
    defaultDurationMinutes: 30,
    order: 6,
  })
  await commands.createTask({
    title: 'Оплатити комунальні та перевірити регулярні списання на місяць',
    isReady: true,
    defaultDurationMinutes: 15,
    context: 'Дім',
    order: 7,
  })

  await commands.createTask({
    title: 'Провести браузерну QA-перевірку мобільної версії 390×844 у темній і світлій темах',
    projectId: planuiProject.id,
    stageId: stageBento.id,
    isReady: false,
    dependsOnTaskIds: [readyA11yTask.id],
    waitingOn: 'Після перевірки клавіатурних скорочень',
    defaultDurationMinutes: 45,
    order: 8,
  })
  await commands.createTask({
    title: 'Оновити SSL-сертифікат шлюзу після планового нічного вікна',
    projectId: infraProject.id,
    stageId: stageInfraDb.id,
    isReady: false,
    unlockAt: shiftDate(todayDate, 5),
    waitingOn: 'Планове вікно обслуговування у п’ятницю',
    defaultDurationMinutes: 30,
    order: 9,
  })
  await commands.createTask({
    title: 'Зібрати продакшн-бандл Vite з базовим шляхом /planui/',
    projectId: planuiProject.id,
    stageId: stageRelease.id,
    isReady: false,
    defaultDurationMinutes: 30,
    order: 10,
  })

  const routineMorning = await commands.create('routines', {
    title: 'Ранковий перегляд фокусу дня',
    kind: 'daily',
    weeklyTarget: null,
  })
  await commands.create('routines', {
    title: 'Вечірній підсумок і очищення інбоксу',
    kind: 'daily',
    weeklyTarget: null,
  })
  const routineDesk = await commands.create('routines', {
    title: 'Порядок на робочому столі',
    kind: 'weekly',
    weeklyTarget: 2,
  })
  const routineSport = await commands.create('routines', {
    title: 'Фізичне тренування 45 хв',
    kind: 'weekly',
    weeklyTarget: 3,
  })
  await commands.recordRoutine(routineMorning.id, today)
  await commands.recordRoutine(routineDesk.id, shiftDate(todayDate, -1))
  await commands.recordRoutine(routineSport.id, shiftDate(todayDate, -2))
  await commands.recordRoutine(routineSport.id, today)

  const shiftDay = await commands.create('shiftTemplates', {
    label: 'Денна',
    startTime: '09:00',
    endTime: '18:00',
    endDayOffset: 0,
    color: '#5B46E5',
    order: 0,
  })
  const shiftFocus = await commands.create('shiftTemplates', {
    label: 'Фокус',
    startTime: '10:00',
    endTime: '14:00',
    endDayOffset: 0,
    color: '#15803D',
    order: 1,
  })
  const shiftDuty = await commands.create('shiftTemplates', {
    label: 'Чергування',
    startTime: '20:00',
    endTime: '08:00',
    endDayOffset: 1,
    color: '#B45309',
    order: 2,
  })
  await commands.assignShifts(shiftDay.id, [today, shiftDate(todayDate, 1), shiftDate(todayDate, 4)])
  await commands.assignShifts(shiftFocus.id, [shiftDate(todayDate, 2), shiftDate(todayDate, 5)])
  await commands.assignShifts(shiftDuty.id, [shiftDate(todayDate, 7)])

  await commands.create('events', {
    title: 'Архітектурний синк по релізу PlanUI',
    date: today,
    timeZone: zone,
    color: '#5B46E5',
    timing: {
      kind: 'timed',
      startInstant: resolveLocal(today, '17:00', zone),
      endInstant: resolveLocal(today, '17:45', zone),
      endDayOffset: 0,
    },
    recurrence: null,
    measure: null,
    order: 0,
  })
  await commands.create('events', {
    title: 'Профілактичний огляд у стоматолога',
    date: shiftDate(todayDate, 2),
    timeZone: zone,
    color: '#15803D',
    timing: {
      kind: 'timed',
      startInstant: resolveLocal(shiftDate(todayDate, 2), '10:30', zone),
      endInstant: resolveLocal(shiftDate(todayDate, 2), '11:30', zone),
      endDayOffset: 0,
    },
    recurrence: null,
    measure: null,
    order: 1,
  })
  await commands.create('events', {
    title: 'Тижневий ретро-огляд балансу та цілей',
    date: shiftDate(todayDate, 6),
    timeZone: zone,
    color: '#B45309',
    timing: { kind: 'allDay' },
    recurrence: { everyWeeks: 1, untilDate: null, startChoice: 'earlier', endChoice: 'earlier' },
    measure: null,
    order: 2,
  })

  if (spheres.length >= 4) {
    await commands.create('goals', {
      title: 'Випустити адаптивний PlanUI без візуального шуму',
      sphereId: careerSphere.id,
      folderId: workFolder.id,
      projectId: null,
      folderActiveOnly: false,
      finance: null,
      measure: null,
      startDate: shiftDate(todayDate, -14),
      deadline: shiftDate(todayDate, 25),
      completedAt: null,
      archivedAt: null,
      horizon: 'operational',
      order: 0,
    })
    await commands.create('goals', {
      title: 'Резервний фонд оновлення робочої станції',
      sphereId: financeSphere.id,
      folderId: null,
      projectId: null,
      folderActiveOnly: false,
      finance: { currentAmount: 2850000, targetAmount: 4500000, currency: 'UAH' },
      measure: null,
      startDate: shiftDate(todayDate, -30),
      deadline: shiftDate(todayDate, 75),
      completedAt: null,
      archivedAt: null,
      horizon: 'operational',
      order: 1,
    })
    await commands.create('goals', {
      title: 'Прочитати 16 книг з системної інженерії',
      sphereId: learningSphere.id,
      folderId: null,
      projectId: null,
      folderActiveOnly: false,
      finance: null,
      measure: { kind: 'numeric', unit: 'книг', current: 9, target: 16 },
      startDate: shiftDate(todayDate, -45),
      deadline: shiftDate(todayDate, 110),
      completedAt: null,
      archivedAt: null,
      horizon: 'vector',
      order: 2,
    })
    await commands.create('goals', {
      title: 'Стабільний режим відновлення та сну 7.5+ год',
      sphereId: sleepSphere.id,
      folderId: null,
      projectId: null,
      folderActiveOnly: false,
      finance: null,
      measure: null,
      startDate: shiftDate(todayDate, -20),
      deadline: null,
      completedAt: null,
      archivedAt: null,
      horizon: 'vector',
      order: 3,
    })
  }

  const techWishes = await commands.create('wishFolders', {
    title: 'Робоче місце й техніка',
    parentFolderId: null,
    measure: null,
    order: 0,
  })
  const cablesSubfolder = await commands.create('wishFolders', {
    title: 'Периферія та аксесуари',
    parentFolderId: techWishes.id,
    measure: null,
    order: 1,
  })
  const travelWishes = await commands.create('wishFolders', {
    title: 'Подорожі та обов’язкові витрати',
    parentFolderId: null,
    measure: null,
    order: 2,
  })

  await commands.create('wishes', {
    title: 'Монітор 27" 4K OLED для вечірньої роботи',
    wishFolderId: techWishes.id,
    kind: 'purchase',
    urgency: 'timely',
    currency: 'UAH',
    price: { amount: '28900', currency: 'UAH' },
    saved: { amount: '16400', currency: 'UAH' },
    deadline: null,
    tags: [],
    blockedByProjectId: null,
    unlocksProjectId: null,
    purchasedAt: null,
    order: 0,
  })
  await commands.create('wishes', {
    title: 'Магнітні тримачі кабелів і алюмінієвий лоток під стіл',
    wishFolderId: cablesSubfolder.id,
    kind: 'purchase',
    urgency: 'flexible',
    currency: 'UAH',
    price: { amount: '2450', currency: 'UAH' },
    saved: null,
    deadline: null,
    tags: [],
    blockedByProjectId: roomProject.id,
    unlocksProjectId: null,
    purchasedAt: null,
    order: 0,
  })
  await commands.create('wishes', {
    title: 'Тиха бездротова механічна клавіатура з українським гравіюванням',
    wishFolderId: techWishes.id,
    kind: 'purchase',
    urgency: 'longTerm',
    currency: 'UAH',
    price: { amount: '6200', currency: 'UAH' },
    saved: null,
    deadline: null,
    tags: [],
    blockedByProjectId: null,
    unlocksProjectId: null,
    purchasedAt: null,
    order: 1,
  })
  await commands.create('wishes', {
    title: 'Вікенд у Карпатах без ноутбука та сповіщень',
    wishFolderId: travelWishes.id,
    kind: 'leisure',
    urgency: 'seasonal',
    seasonTag: 'warm',
    currency: 'UAH',
    price: { amount: '8500', currency: 'UAH' },
    saved: null,
    deadline: null,
    tags: ['гори', 'відновлення'],
    blockedByProjectId: null,
    unlocksProjectId: null,
    purchasedAt: null,
    order: 0,
  })
  await commands.create('wishes', {
    title: 'Річне техобслуговування гальм і трансмісії велосипеда',
    wishFolderId: travelWishes.id,
    kind: 'obligation',
    urgency: 'timely',
    currency: 'UAH',
    price: { amount: '3200', currency: 'UAH' },
    saved: { amount: '3200', currency: 'UAH' },
    deadline: shiftDate(todayDate, 18),
    tags: [],
    blockedByProjectId: null,
    unlocksProjectId: null,
    purchasedAt: null,
    order: 1,
  })
  const boughtThermos = await commands.create('wishes', {
    title: 'Сталевий термос 750 мл з вакуумною ізоляцією',
    wishFolderId: null,
    kind: 'purchase',
    urgency: 'seasonal',
    seasonTag: 'winter',
    currency: 'UAH',
    price: { amount: '1350', currency: 'UAH' },
    saved: { amount: '1350', currency: 'UAH' },
    deadline: null,
    tags: [],
    blockedByProjectId: null,
    unlocksProjectId: null,
    purchasedAt: null,
    order: 2,
  })
  await commands.purchaseWish(boughtThermos.id)
}
