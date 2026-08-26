export type Lang = 'en' | 'zh';

export const translations = {
  en: {
    // App
    appName: 'RepoHarbor',
    appTagline: 'Git Repository Mirror & Sync',

    // Nav
    navRepositories: 'Repositories',
    navTasks: 'Sync Tasks',
    navSettings: 'Settings',

    // Repository view
    searchRepos: 'Search repositories...',
    addRepo: 'Add Repository',
    noRepos: 'No repositories yet',
    noReposHint: 'Add a Git repository URL to get started',
    noSyncItems: 'No sync items for this repository',
    noSyncItemsHint: 'Create a sync item to start mirroring',
    addSyncItem: 'Add Sync Item',
    syncNow: 'Sync Now',
    syncing: 'Syncing...',
    branch: 'Branch',
    mirror: 'Mirror',
    status: 'Status',
    lastSynced: 'Last Synced',
    notSynced: 'Not synced',
    taskHistory: 'Task History',
    dock: 'Dock',
    repo: 'Repository',
    type: 'Type',
    source: 'Source',
    releases: 'Releases',
    preview: 'Preview',
    execute: 'Execute',
    cancel: 'Cancel',
    delete: 'Delete',
    confirmDelete: 'Are you sure?',
    deleteDock: 'Delete Dock',
    deleteSyncItem: 'Delete Sync Item',
    loading: 'Loading...',
    cannotDeleteRunning: 'Cannot delete: a sync task is still running. Cancel it first.',
    willDeleteItems: 'Will delete {count} sync item(s).',
    willDeleteTasks: 'Will delete {count} task record(s).',
    emptyDock: 'This dock is empty.',
    noTaskRecords: 'No task records to delete.',
    alsoDeleteFiles: 'Also delete local files',
    move: 'Move',
    excludePatterns: 'Exclude Patterns',
    localPathOverride: 'Local Path Override',
    syncFrequency: 'Sync Frequency',
    proxy: 'Proxy',

    // Task history view
    taskId: 'Task ID',
    startedAt: 'Started',
    finishedAt: 'Finished',
    duration: 'Duration',
    repository: 'Repository',
    filesAdded: 'Added',
    filesModified: 'Modified',
    filesDeleted: 'Deleted',
    errorMessage: 'Error',
    filterByStatus: 'Filter by status',
    allStatuses: 'All statuses',
    noTasks: 'No sync tasks yet',

    // Settings
    settingsGeneral: 'General',
    settingsDocks: 'Docks',
    settingsAdvanced: 'Advanced',
    defaultProxy: 'Default Proxy',
    cacheTtl: 'Cache TTL (days)',
    pauseTimeout: 'Pause Timeout (hours)',
    gitPath: 'Git Path',
    theme: 'Theme',
    themeSystem: 'System',
    themeLight: 'Light',
    themeDark: 'Dark',
    llmApiKey: 'LLM API Key',
    llmModel: 'LLM Model',
    llmEndpoint: 'API Endpoint',
    llmApiFormat: 'API Format',
    llmSettings: 'LLM Configuration',
    configManagement: 'Config Management',
    scheduledChecksumAction: 'Scheduled Checksum Action',
    scheduledChecksumActionHint: 'Default action for checksum mismatches during scheduled release syncs',
    save: 'Save',
    saving: 'Saving...',
    exportConfig: 'Export Config',
    importConfig: 'Import Config',
    settingsSaved: 'Settings saved',

    // Dock management
    dockName: 'Dock Name',
    rootPath: 'Root Path',
    namingStrategy: 'Naming Strategy',
    namingStrategyHint: 'Variables: {owner} {repo} {branch} {type} {host}. {type} maps to source/releases. Without {type}, release items auto-append -releases suffix.',
    namingStrategyPreview: 'Example Path',
    namingStrategyUnknownVar: 'Unknown variable: {var}',
    namingStrategySeparator: 'Use forward slashes (/) as path separator',
    namingStrategyTooLong: 'Naming strategy exceeds 200 characters',
    namingStrategyEmpty: 'Naming strategy cannot be empty',
    pathInvalid: 'Path format is invalid',
    pathDriveNotExist: 'Drive does not exist',
    pathValidating: 'Validating...',
    pathAccessible: 'Path is valid',
    directoryNotEmpty: 'This directory is not empty. First sync will perform incremental comparison.',
    addDock: 'Add Dock',
    editDock: 'Edit Dock',
    noDocks: 'No docks configured',
    noDocksHint: 'Create a dock to organize your repositories',

    // Modals
    createDock: 'Create Dock',
    addRepository: 'Add Repository',
    repositoryUrl: 'Repository URL',
    create: 'Create',
    add: 'Add',
    edit: 'Edit',
    close: 'Close',
    selectFolder: 'Select Folder',
    createFolder: 'Create Folder',
    folderNotExist: 'Folder does not exist.',
    driveNotExist: 'Drive does not exist.',
    creating: 'Creating...',

    // Sync operations
    syncCompleted: 'Sync completed',
    syncFailed: 'Sync failed',
    syncPaused: 'Sync paused: exceptions detected',
    previewReady: 'Preview ready',
    noChanges: 'No changes detected',
    exceptionsDetected: 'Exceptions detected - review required',

    // Status labels
    statusSuccess: 'Success',
    statusFailed: 'Failed',
    statusPending: 'Pending',
    statusRunning: 'Running',
    statusNever: 'Never',

    // Misc
    items: 'items',
    selected: 'selected',
    actions: 'Actions',
    language: 'Language',
    english: 'English',
    chinese: '中文',

    // Issue 3: Dock selection
    selectDock: 'Select Dock',
    selectDockHint: 'Choose a dock to associate with this repository',
    noDocksAvailable: 'No docks available. Create a dock first in Settings.',

    // Issue 5: Add sync item modal
    addSyncItemTitle: 'Add Sync Item',
    editSyncItemTitle: 'Edit Sync Item',
    subdirectory: 'Subdirectory',
    subdirectoryHint: 'Sync only this subpath (e.g. src/). Leave empty for full repo.',
    excludePatternsHint: 'Comma-separated glob patterns (e.g. *.md,docs/)',

    // Release filter
    releaseKeepVersions: 'Keep Versions',
    releaseKeepVersionsHint: 'Number of latest releases to keep (0 = keep all)',
    releasePlatforms: 'Platforms',
    releasePlatformsHint: 'Comma-separated OS filters (e.g. win, linux, macos)',
    releaseOs: 'Operating System',
    releaseOsHint: 'Select target platforms to filter assets',
    releaseArchitecture: 'Architecture',
    releaseArchitectureHint: 'Filter assets by CPU architecture (auto-added to include patterns)',
    releaseFormats: 'Formats',
    releaseFormatsHint: 'Comma-separated file extensions (e.g. exe, msi, dmg, zip)',
    releaseIncludePatterns: 'Custom Include Patterns',
    releaseIncludePatternsHint: 'Regex patterns (one per line). Architecture filters above are auto-added.',
    releaseExcludePatterns: 'Exclude Patterns',
    releaseExcludePatternsHint: 'Regex patterns (one per line). Skip matching assets.',
    releaseChecksumProtection: 'Checksum Protection',
    releaseChecksumProtectionHint: 'Prevent deleting assets whose checksum has changed.',

    // Checksum mismatch
    checksumMismatch: 'Checksum Mismatch',
    checksumMismatchWarning: 'The following files have checksum mismatches. Choose how to proceed:',
    overwriteFiles: 'Overwrite',
    overwriteFilesHint: 'Replace local files with new versions',
    keepExisting: 'Keep Existing',
    keepExistingHint: 'Keep local files, only sync non-mismatched files',
    skipMismatched: 'Skip Mismatched',
    skipMismatchedHint: 'Skip mismatched files, keep old versions',
    oldChecksum: 'Old Checksum',
    newChecksum: 'New Checksum',

    // Issue 7: Aggregated status
    statusSynced: 'Synced',
    statusPartial: 'Partial',
    statusNotSynced: 'Not Synced',
    syncStatus: 'Sync Status',
    syncItems: 'Sync Items',

    // Issue 9: Move to dock
    moveToDock: 'Move to Dock',
    selectTargetDock: 'Target Dock',
    moveSuccess: 'Moved successfully',
    moveFailed: 'Move failed',

    // Issue 10: Move options
    moveItemOnly: 'Move item only',
    moveWithFiles: 'Move item + local files',
    moveItemOnlyHint: 'Just change the dock association',
    moveWithFilesHint: 'Also physically move local files',

    // Issue 13: Settings reorganization
    settingsProgram: 'Program',
    settingsAppearance: 'Appearance',
    fontSize: 'Font Size',
    fontSizeSmall: 'Small',
    fontSizeMedium: 'Medium',
    fontSizeLarge: 'Large',

    // Issue 12: Drag and drop
    dragRepoToDock: 'Drag repo to dock',
    dropToDock: 'Drop to {name}',
    docksSection: 'Docks',

    // Scheduler
    schedulerRunning: 'Scheduler Running',
    schedulerPaused: 'Scheduler Paused',
    schedulerItemsScheduled: '{count} items scheduled',

    // Sync frequency
    syncFrequencyHint: 'Interval format: 1d, 12h, 30m, 1h30m',
    syncFrequencyPlaceholder: '1d, 12h, 30m, 1h30m',

    // Log settings
    logRetentionDays: 'Log Retention (days)',
    logRetentionCount: 'Log Retention (count)',
    cleanupLogs: 'Clean Up Logs',
    logsCleaned: 'Deleted {count} old logs',

    // Error categories
    errorCategory: 'Error Category',
    allCategories: 'All categories',
    network: 'Network',
    auth: 'Auth',
    notFound: 'Not Found',
    gitError: 'Git Error',
    apiRateLimit: 'API Rate Limit',
    unknown: 'Unknown',

    // Task history filters
    dateFrom: 'From',
    dateTo: 'To',
    sortBy: 'Sort By',
    sortDir: 'Direction',
    ascending: 'Ascending',
    descending: 'Descending',
    showingRange: 'Showing {from}-{to} of {total}',

    // Wizard
    wizardWelcome: 'Welcome to RepoHarbor',
    wizardWelcomeDesc: 'RepoHarbor helps you mirror and sync Git repositories locally. Let\'s set up your first dock to get started.',
    wizardStoragePath: 'Default Storage Path',
    wizardCreateDock: 'Create Your First Dock',
    wizardGetStarted: 'Get Started!',
    wizardDockName: 'Dock Name',
    wizardDockPath: 'Dock Root Path',
    wizardNext: 'Next',
    wizardBack: 'Back',

    // Release sync preview
    releaseSyncPreviewTitle: 'Release Sync Preview',
    releaseSyncPreviewHint: 'Review the changes before proceeding with release sync.',
    filesToDownload: 'Files to Download',
    filesToDelete: 'Files to Delete',
    unchangedFiles: 'Unchanged Files',
    totalDownloadSize: 'Total Download Size',
    totalDeleteSize: 'Total Delete Size',
    noFilesToDownload: 'No files to download.',
    noFilesToDelete: 'No files to delete.',
    secondaryConfirmationWarning: 'This sync involves a large number of files or data. Please confirm you want to proceed.',
    iUnderstandTheRisks: 'I understand the risks',
    checksumProtectionNotice: 'Checksum protection is enabled. The delete list is an upper bound — only files with matching checksums will be deleted.',
    confirmSync: 'Confirm Sync',
  },

  zh: {
    // App
    appName: 'RepoHarbor',
    appTagline: 'Git 仓库镜像与同步',

    // Nav
    navRepositories: '仓库',
    navTasks: '同步任务',
    navSettings: '设置',

    // Repository view
    searchRepos: '搜索仓库...',
    addRepo: '添加仓库',
    noRepos: '暂无仓库',
    noReposHint: '添加 Git 仓库地址以开始',
    noSyncItems: '此仓库暂无同步项',
    noSyncItemsHint: '创建同步项以开始镜像',
    addSyncItem: '添加同步项',
    syncNow: '立即同步',
    syncing: '同步中...',
    branch: '分支',
    mirror: '镜像',
    status: '状态',
    lastSynced: '上次同步',
    notSynced: '未同步',
    taskHistory: '任务历史',
    dock: '渡口',
    repo: '仓库',
    type: '类型',
    source: '源码',
    releases: '发布',
    preview: '预览',
    execute: '执行',
    cancel: '取消',
    delete: '删除',
    confirmDelete: '确定删除吗？',
    deleteDock: '删除渡口',
    deleteSyncItem: '删除同步项',
    loading: '加载中...',
    cannotDeleteRunning: '无法删除：仍有同步任务运行中，请先取消。',
    willDeleteItems: '将删除 {count} 个同步项。',
    willDeleteTasks: '将删除 {count} 条任务记录。',
    emptyDock: '此渡口为空。',
    noTaskRecords: '无任务记录需要删除。',
    alsoDeleteFiles: '同时删除本地文件',
    move: '移动',
    excludePatterns: '排除规则',
    localPathOverride: '本地路径覆盖',
    syncFrequency: '同步频率',
    proxy: '代理',

    // Task history view
    taskId: '任务 ID',
    startedAt: '开始时间',
    finishedAt: '结束时间',
    duration: '耗时',
    repository: '仓库',
    filesAdded: '新增',
    filesModified: '修改',
    filesDeleted: '删除',
    errorMessage: '错误信息',
    filterByStatus: '按状态筛选',
    allStatuses: '全部状态',
    noTasks: '暂无同步任务',

    // Settings
    settingsGeneral: '常规',
    settingsDocks: '渡口',
    settingsAdvanced: '高级',
    defaultProxy: '默认代理',
    cacheTtl: '缓存保留（天）',
    pauseTimeout: '暂停超时（小时）',
    gitPath: 'Git 路径',
    theme: '主题',
    themeSystem: '跟随系统',
    themeLight: '浅色',
    themeDark: '深色',
    llmApiKey: 'LLM API Key',
    llmModel: 'LLM 模型',
    llmEndpoint: 'API 地址',
    llmApiFormat: 'API 格式',
    llmSettings: 'LLM 配置',
    configManagement: '配置管理',
    scheduledChecksumAction: '定时校验和策略',
    scheduledChecksumActionHint: '定时调度 Release 同步时检测到校验和不匹配的默认处理方式',
    save: '保存',
    saving: '保存中...',
    exportConfig: '导出配置',
    importConfig: '导入配置',
    settingsSaved: '设置已保存',

    // Dock management
    dockName: '渡口名称',
    rootPath: '根目录',
    namingStrategy: '命名策略',
    namingStrategyHint: '可用变量：{owner} {repo} {branch} {type} {host}。{type} 映射为 source/releases。不含 {type} 时，Release 项自动追加 -releases 后缀。',
    namingStrategyPreview: '示例路径',
    namingStrategyUnknownVar: '未知变量：{var}',
    namingStrategySeparator: '请使用正斜杠（/）作为路径分隔符',
    namingStrategyTooLong: '命名策略超过 200 字符',
    namingStrategyEmpty: '命名策略不能为空',
    pathInvalid: '路径格式无效',
    pathDriveNotExist: '驱动器不存在',
    pathValidating: '验证中...',
    pathAccessible: '路径有效',
    directoryNotEmpty: '此目录非空。首次同步将进行增量对比。',
    addDock: '添加渡口',
    editDock: '编辑渡口',
    noDocks: '暂无渡口',
    noDocksHint: '创建渡口以组织仓库',

    // Modals
    createDock: '创建渡口',
    addRepository: '添加仓库',
    repositoryUrl: '仓库地址',
    create: '创建',
    add: '添加',
    edit: '编辑',
    close: '关闭',
    selectFolder: '选择文件夹',
    createFolder: '创建文件夹',
    folderNotExist: '文件夹不存在。',
    driveNotExist: '驱动器不存在。',
    creating: '创建中...',

    // Sync operations
    syncCompleted: '同步完成',
    syncFailed: '同步失败',
    syncPaused: '同步已暂停：检测到异常',
    previewReady: '预览就绪',
    noChanges: '未检测到变更',
    exceptionsDetected: '检测到异常 - 需要审查',

    // Status labels
    statusSuccess: '成功',
    statusFailed: '失败',
    statusPending: '等待中',
    statusRunning: '运行中',
    statusNever: '未执行',

    // Misc
    items: '项',
    selected: '已选',
    actions: '操作',
    language: '语言',
    english: 'English',
    chinese: '中文',

    // Issue 3: Dock selection
    selectDock: '选择渡口',
    selectDockHint: '选择关联到此仓库的渡口',
    noDocksAvailable: '暂无可用渡口，请先在设置中创建。',

    // Issue 5: Add sync item modal
    addSyncItemTitle: '添加同步项',
    editSyncItemTitle: '编辑同步项',
    subdirectory: '子目录',
    subdirectoryHint: '仅同步此子路径（如 src/），留空同步整个仓库',
    excludePatternsHint: '逗号分隔的 glob 规则（如 *.md,docs/）',

    // Release filter
    releaseKeepVersions: '保留版本数',
    releaseKeepVersionsHint: '保留最近若干个版本（0 = 保留全部）',
    releasePlatforms: '平台',
    releasePlatformsHint: '逗号分隔的操作系统过滤（如 win, linux, macos）',
    releaseOs: '操作系统',
    releaseOsHint: '选择目标平台以过滤制品',
    releaseArchitecture: '架构',
    releaseArchitectureHint: '按 CPU 架构过滤制品（自动添加到包含规则）',
    releaseFormats: '格式',
    releaseFormatsHint: '逗号分隔的文件后缀（如 exe, msi, dmg, zip）',
    releaseIncludePatterns: '自定义包含规则',
    releaseIncludePatternsHint: '正则表达式，每行一个。上方的架构过滤会自动添加。',
    releaseExcludePatterns: '排除规则',
    releaseExcludePatternsHint: '正则表达式，每行一个。跳过匹配的资产文件。',
    releaseChecksumProtection: '校验和保护',
    releaseChecksumProtectionHint: '校验和变化时不删除已有资产文件。',

    // Checksum mismatch
    checksumMismatch: '校验和不匹配',
    checksumMismatchWarning: '以下文件的校验和发生变化，请选择处理方式：',
    overwriteFiles: '覆盖',
    overwriteFilesHint: '用新文件替换本地文件',
    keepExisting: '保留现有',
    keepExistingHint: '保留本地文件，仅同步未变化的文件',
    skipMismatched: '跳过不匹配',
    skipMismatchedHint: '跳过不匹配的文件，保留旧版本',
    oldChecksum: '旧校验和',
    newChecksum: '新校验和',

    // Issue 7: Aggregated status
    statusSynced: '已同步',
    statusPartial: '部分同步',
    statusNotSynced: '未同步',
    syncStatus: '同步状态',
    syncItems: '同步项',

    // Issue 9: Move to dock
    moveToDock: '移至渡口',
    selectTargetDock: '目标渡口',
    moveSuccess: '移动成功',
    moveFailed: '移动失败',

    // Issue 10: Move options
    moveItemOnly: '仅移动同步项',
    moveWithFiles: '移动同步项 + 本地文件',
    moveItemOnlyHint: '仅更改渡口关联',
    moveWithFilesHint: '同时物理移动本地文件',

    // Issue 13: Settings reorganization
    settingsProgram: '程序',
    settingsAppearance: '外观',
    fontSize: '字体大小',
    fontSizeSmall: '小',
    fontSizeMedium: '中',
    fontSizeLarge: '大',

    // Issue 12: Drag and drop
    dragRepoToDock: '拖拽仓库到渡口',
    dropToDock: '拖至 {name}',
    docksSection: '渡口',

    // Scheduler
    schedulerRunning: '调度器运行中',
    schedulerPaused: '调度器已暂停',
    schedulerItemsScheduled: '{count} 项已调度',

    // Sync frequency
    syncFrequencyHint: '间隔格式：1d, 12h, 30m, 1h30m',
    syncFrequencyPlaceholder: '1d, 12h, 30m, 1h30m',

    // Log settings
    logRetentionDays: '日志保留（天）',
    logRetentionCount: '日志保留（条数）',
    cleanupLogs: '清理日志',
    logsCleaned: '已删除 {count} 条旧日志',

    // Error categories
    errorCategory: '错误类别',
    allCategories: '全部类别',
    network: '网络',
    auth: '认证',
    notFound: '未找到',
    gitError: 'Git 错误',
    apiRateLimit: 'API 限流',
    unknown: '未知',

    // Task history filters
    dateFrom: '开始日期',
    dateTo: '结束日期',
    sortBy: '排序',
    sortDir: '方向',
    ascending: '升序',
    descending: '降序',
    showingRange: '显示 {from}-{to}，共 {total}',

    // Wizard
    wizardWelcome: '欢迎使用 RepoHarbor',
    wizardWelcomeDesc: 'RepoHarbor 帮助您在本地镜像和同步 Git 仓库。让我们创建第一个渡口来开始。',
    wizardStoragePath: '默认存储路径',
    wizardCreateDock: '创建您的第一个渡口',
    wizardGetStarted: '开始使用！',
    wizardDockName: '渡口名称',
    wizardDockPath: '渡口根目录',
    wizardNext: '下一步',
    wizardBack: '上一步',

    // Release sync preview
    releaseSyncPreviewTitle: 'Release 同步预览',
    releaseSyncPreviewHint: '在执行 Release 同步前请审查变更内容。',
    filesToDownload: '待下载文件',
    filesToDelete: '待删除文件',
    unchangedFiles: '未变更文件',
    totalDownloadSize: '下载总量',
    totalDeleteSize: '删除总量',
    noFilesToDownload: '无待下载文件。',
    noFilesToDelete: '无待删除文件。',
    secondaryConfirmationWarning: '此次同步涉及大量文件或数据，请确认是否继续。',
    iUnderstandTheRisks: '我了解风险',
    checksumProtectionNotice: '已启用校验和保护。删除列表为上限 — 仅校验和匹配的文件会被删除。',
    confirmSync: '确认同步',
  },
} as const;

export type TranslationKey = keyof typeof translations.en;

export function getTranslator(lang: Lang) {
  return (key: TranslationKey): string => translations[lang][key] ?? translations.en[key] ?? key;
}
