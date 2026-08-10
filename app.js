(() => {
  'use strict';

  const STORAGE_KEY = 'dzienniczek-hormonu-wzrostu-v1';
  const BACKUP_STORAGE_KEY = 'dzienniczek-hormonu-wzrostu-v1-backup';
  const BACKUP_REMINDER_KEY = 'dzienniczek-hormonu-backup-reminder-v1';
  const BACKUP_REMINDER_INTERVAL_MS = 3 * 24 * 60 * 60 * 1000;
  const AUTO_IMPORT_BACKUP_KEY = 'dzienniczek-hormonu-wzrostu-auto-import-backup-v1';
  const PERMISSIONS_ONBOARDING_STORAGE_KEY = 'dzienniczek-hormonu-zgody-onboarding';
  const PERMISSIONS_ONBOARDING_REVISION = 'permissions-v2';
  const BACKUP_FORMAT_VERSION = 2;
  const MAX_BACKUP_FILE_SIZE = 10 * 1024 * 1024;
  const MAX_NOTE_LENGTH = 1000;
  const MAX_PROFILE_MEDICAL_TEXT_LENGTH = 2000;
  const MAX_PROFILE_MEASUREMENTS = 500;
  const MAX_PROFILE_DOSE_CHANGES = 500;
  const ALLOWED_UNITS = new Set(['mg', 'ml', 'IU', 'j.m.']);
  const ALLOWED_SIDES = new Set(['lewa', 'prawa']);
  const ALLOWED_SITES = new Set(['brzuch', 'udo', 'ramię', 'pośladek', 'łopatka']);
  const ALLOWED_STATUSES = new Set(['given', 'skipped']);
  const ALLOWED_AMPOULE_STATUSES = new Set(['active', 'paused', 'finished']);
  const ALLOWED_THEME_MODES = new Set([
    'system',
    'light',
    'dark',
    'elegant',
    'amber',
    'silver',
    'lavender',
  ]);
  const DEFAULT_THEME_MODE = 'system';
  const ALLOWED_FONT_SIZES = new Set(['small', 'standard', 'large', 'xlarge']);
  const DEFAULT_FONT_SIZE = 'standard';
  const ALLOWED_FONT_STYLES = new Set(['system', 'readable', 'classic']);
  const DEFAULT_FONT_STYLE = 'system';
  const DEFAULT_AMPOULE_VOLUME_ML = '10';
  const DATA_SCHEMA_VERSION = 14;
  const DEFAULT_PROFILE_ID = 'profile-1';
  const DEFAULT_PROFILE_NAME = 'Profil 1';
  const DEFAULT_PROFILE_COLOR = 'teal';
  const DEFAULT_PROFILE_ICON = '🙂';
  const MAX_PROFILES = 20;
  const ALLOWED_PROFILE_COLORS = new Set(['teal', 'blue', 'violet', 'rose', 'amber', 'green']);
  const ALLOWED_PROFILE_ICONS = new Set(['🧒', '👧', '👦', '🙂', '⭐', '💚', '💙', '💜']);
  const startupWarnings = [];
  const MONTHS = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];
  const MONTHS_NORMALIZED = {
    stycznia: 0, styczen: 0,
    lutego: 1, luty: 1,
    marca: 2, marzec: 2,
    kwietnia: 3, kwiecien: 3,
    maja: 4, maj: 4,
    czerwca: 5, czerwiec: 5,
    lipca: 6, lipiec: 6,
    sierpnia: 7, sierpien: 7,
    wrzesnia: 8, wrzesien: 8,
    pazdziernika: 9, pazdziernik: 9,
    listopada: 10, listopad: 10,
    grudnia: 11, grudzien: 11
  };

  const SITE_LABELS = {
    brzuch: 'brzuch',
    udo: 'udo',
    'ramię': 'ramię',
    'pośladek': 'pośladek',
    'łopatka': 'łopatka'
  };

  const ROTATION = [
    ['lewa', 'brzuch'], ['prawa', 'brzuch'],
    ['lewa', 'udo'], ['prawa', 'udo'],
    ['lewa', 'pośladek'], ['prawa', 'pośladek'],
    ['lewa', 'ramię'], ['prawa', 'ramię'],
    ['lewa', 'łopatka'], ['prawa', 'łopatka']
  ];

  const DEFAULT_PROFILE_SETTINGS = Object.freeze({
    defaultDose: '1,0',
    unit: 'mg',
    defaultTime: '20:00',
    voiceFeedback: false,
    voiceConfirm: true,
    reminderEnabled: true,
    reminderTime: '21:00',
    ampouleStartDate: '',
    ampouleStartNumber: 1,
    ampouleVolumeMl: DEFAULT_AMPOULE_VOLUME_ML,
    ampouleDoseMl: '',
    ampouleDoseCount: 10,
    ampouleMaxOpenDays: ''
  });

  const DEFAULT_APP_META = Object.freeze({
    onboardingCompleted: false,
    setupCompleted: false
  });

  const defaultData = createDefaultData();

  let data = attachActiveProfileAliases(structuredCloneSafe(defaultData));
  let lastKnownLocalDate = localDateISO();
  let activeView = 'today';
  let todayDashboardMode = getAvailableProfiles().length > 1 ? 'all' : 'profile';
  let calendarProfileScope = data.activeProfileId;
  let historyProfileScope = data.activeProfileId;
  let reportProfileScope = data.activeProfileId;
  let selectedCalendarDate = localDateISO();
  let calendarCursor = startOfMonth(new Date());
  let deferredInstallPrompt = null;
  let recognition = null;
  let isListening = false;
  let lastRecognizedText = '';
  let quickDraft = createInitialQuickDraft();
  let quickDraftTouched = false;
  let lastEntryUndoOperation = null;
  let midnightTimer = null;
  const reminderTimers = new Map();
  const reminderInFlightProfiles = new Set();
  let serviceWorkerRegistration = null;
  let dataDialogReturnTarget = null;
  let pendingImportPreview = null;
  let currentAppVersion = '1.0.0';

  const el = {};

  document.addEventListener('DOMContentLoaded', init);

  async function init() {
    cacheElements();
    document.documentElement.classList.toggle('native-android', isNativeAndroidApp());
    if (window.matchMedia('(max-width: 700px)').matches) {
      document.getElementById('history-filter-disclosure')?.removeAttribute('open');
    }
    try {
      await initializeSecureStorage();
      data = attachActiveProfileAliases(loadData());
      resetRuntimeStateAfterSecureLoad();
      applyThemePreference();
    } catch (error) {
      console.error('Nie udało się uruchomić bezpiecznego magazynu:', error);
      if (el['security-startup-message']) {
        el['security-startup-message'].textContent =
          'Nie można bezpiecznie odczytać danych. Aplikacja nie uruchomi się bez szyfrowanego magazynu.';
      }
      document.documentElement.classList.remove('security-pending');
      document.documentElement.classList.add('security-startup-failed');
      return;
    }
    const launchedProfileChanged = applyProfileFromLaunchUrl();
    if (launchedProfileChanged) resetQuickDraftForToday();
    bindEvents();
    bindThemePreferences();
    bindSecurityEvents();
    bindNativeEvents();
    configureSpeechRecognition();
    updateCurrentDateHeader();
    loadVersion();
    renderAll();
    renderSecuritySettings();
    if (el['security-startup-cover']) el['security-startup-cover'].hidden = true;
    enforceInitialSecurityLock();
    switchView(viewFromHash(), { updateHash: false, focus: false, smooth: false });
    await registerServiceWorker();
    updateOnlineInstallState();
    await updatePermissionStatuses();
    scheduleDailyReminder();
    scheduleMidnightRefresh();
    checkReminderDue();
    if (!maybeShowFirstRunSetup()) maybeShowFirstRunPermissions();
    flushStartupWarnings();
    maybeScheduleBackupReminder();
  }

  function cacheElements() {
    const ids = [
      'current-date-label', 'today-entry-date', 'today-dose', 'today-time', 'today-status-heading', 'today-status-badge',
      'today-profile-switcher', 'all-profiles-dashboard', 'all-profiles-progress', 'all-profiles-list', 'single-profile-dashboard',
      'today-profile-avatar', 'main-action-eyebrow', 'main-profile-name', 'main-status-badge',
      'main-place-value', 'main-dose-value', 'main-time-value', 'main-ampoule-value', 'main-dose-number-value', 'main-remaining-ml-value', 'main-doses-left-value', 'main-ampoule-open-value',
      'ampoule-progress', 'ampoule-progress-label', 'ampoule-progress-percent', 'ampoule-progress-fill', 'ampoule-progress-marker', 'ampoule-progress-caption',
      'main-action-heading', 'main-action-text', 'recommended-save-button', 'recommended-edit-button', 'recommended-skip-button', 'recommended-manual-button',
      'ampoule-start-main-button', 'ampoule-alert', 'ampoule-alert-title', 'ampoule-alert-text',
      'ampoule-quick-dialog', 'ampoule-quick-form', 'ampoule-quick-close-button', 'ampoule-quick-summary',
      'ampoule-quick-number', 'ampoule-quick-date', 'ampoule-quick-dose-count', 'ampoule-quick-max-days',
      'ampoule-quick-warning', 'ampoule-quick-new-button', 'ampoule-quick-advanced-button',
      'today-dose-decrease', 'today-dose-increase', 'today-undo-button', 'today-confirmation',
      'today-reminder-title', 'today-reminder-text', 'today-reminder-button', 'today-details',
      'voice-button', 'voice-help', 'voice-result', 'voice-result-text', 'selected-place', 'save-button', 'save-help',
      'skip-button', 'last-place', 'suggested-place', 'ampoule-status', 'use-suggestion-button', 'mini-calendar', 'recent-list',
      'date-chip', 'dose-chip', 'time-chip', 'place-field', 'entry-dialog', 'entry-form',
      'entry-dialog-title', 'entry-id', 'entry-date', 'entry-time', 'entry-dose', 'entry-unit', 'entry-side',
      'entry-site', 'entry-status', 'entry-note', 'delete-entry-button', 'dialog-close-button',
      'dialog-cancel-button', 'toast-region', 'live-region', 'calendar-prev', 'calendar-next', 'calendar-today-button',
      'calendar-month-label', 'calendar-month-summary', 'calendar-grid', 'calendar-profile-filter', 'calendar-scope-label', 'calendar-profile-legend', 'selected-day-label', 'selected-day-entries',
      'add-for-selected-day', 'history-profile-filter', 'history-scope-label', 'history-search', 'status-filter', 'site-filter', 'history-correction-filter', 'history-clear-filters', 'history-list',
      'history-empty', 'settings-dose', 'settings-unit', 'settings-time', 'settings-dose-effective-date', 'settings-dose-change-note', 'ampoule-start-date',
      'ampoule-start-number', 'ampoule-volume', 'ampoule-dose-ml', 'ampoule-dose-count', 'ampoule-max-open-days', 'ampoule-start-today-button', 'ampoule-new-button',
      'ampoule-management-summary', 'ampoule-list', 'voice-feedback-toggle',
      'voice-confirm-toggle', 'save-voice-settings-button', 'save-settings-button', 'reminder-enabled-toggle', 'reminder-time',
      'save-reminder-button', 'notification-permission-status', 'request-notification-button',
      'test-notification-button', 'reminder-diagnostics-overall', 'reminder-diagnostic-permission',
      'reminder-diagnostic-channel', 'reminder-diagnostic-exact-alarm', 'reminder-diagnostic-next',
      'reminder-diagnostics-note', 'reminder-diagnostics-checked', 'refresh-reminder-diagnostics-button',
      'open-notification-settings-button', 'request-exact-alarm-button',
      'report-profile-filter', 'report-date-from', 'report-date-to', 'report-include-ampoules', 'report-scope-summary', 'report-preview-button', 'export-report-button', 'backup-panel-button',
      'report-preview-dialog', 'report-preview-close-button', 'report-preview-frame', 'report-print-button',
      'export-report-dialog', 'export-report-close-button', 'backup-dialog', 'backup-close-button',
      'export-pdf-button', 'export-word-button', 'export-json-button', 'export-profile-json-button', 'export-csv-button', 'import-button',
      'restore-auto-backup-button', 'auto-backup-summary', 'import-preview', 'import-preview-summary', 'import-preview-profiles',
      'import-preview-warning', 'import-confirm-button', 'import-cancel-button',
      'backup-password', 'backup-password-confirm', 'import-file', 'clear-data-button', 'data-backup-section', 'header-install-button',
      'desktop-install-button', 'settings-install-button', 'version-label', 'permissions-dialog',
      'pwa-install-dialog', 'pwa-install-dialog-note', 'pwa-install-confirm-button', 'pwa-install-later-button',
      'permission-microphone-button', 'permission-notification-button', 'permission-storage-button',
      'permission-microphone-status', 'permission-notification-status', 'permission-storage-status',
      'permissions-finish-button', 'permissions-skip-button', 'microphone-permission-settings', 'notification-permission-settings',
      'storage-permission-settings', 'open-permissions-button', 'place-picker-dialog', 'place-picker-options', 'place-picker-edit-button', 'place-picker-close-button',
      'setup-dialog', 'setup-form', 'setup-step-label', 'setup-progress-fill', 'setup-actions',
      'setup-import-button', 'setup-new-button', 'setup-import-file', 'setup-import-preview', 'setup-import-name', 'setup-import-summary', 'setup-import-confirm',
      'setup-back-button', 'setup-next-button', 'setup-finish-button', 'setup-type-adult', 'setup-type-child', 'setup-profile-name',
      'setup-dose', 'setup-unit', 'setup-time', 'setup-dose-count', 'setup-reminder-enabled', 'setup-reminder-time',
      'active-profile-button', 'active-profile-avatar', 'active-profile-name', 'profiles-summary', 'manage-profiles-button',
      'profiles-dialog', 'profiles-dialog-close-button', 'profiles-list', 'add-profile-button',
      'profile-editor-dialog', 'profile-editor-form', 'profile-editor-title', 'profile-editor-id', 'profile-name-input',
      'profile-icon-options', 'profile-color-options', 'profile-editor-cancel-button', 'profile-editor-close-button',
      'profile-delete-dialog', 'profile-delete-close-button', 'profile-delete-cancel-button', 'profile-delete-confirm-button',
      'profile-delete-name', 'profile-delete-input', 'profile-delete-warning',
      'settings-profile-context', 'settings-profile-avatar', 'settings-profile-name', 'settings-profile-note',
      'profile-health-name', 'profile-health-avatar', 'profile-current-dose', 'profile-latest-height', 'profile-latest-weight', 'profile-regularity-rate',
      'profile-open-treatment-button', 'profile-medical-form', 'profile-birth-date', 'profile-doctor-name', 'profile-clinic-name', 'profile-medication-name', 'profile-diagnosis', 'profile-medical-notes',
      'profile-regularity-summary', 'profile-regularity-chart', 'profile-regularity-details',
      'profile-measurement-form', 'profile-measurement-date', 'profile-height-cm', 'profile-weight-kg', 'profile-measurement-note', 'profile-measurement-list',
      'profile-dose-history-form', 'profile-dose-history-date', 'profile-dose-history-value', 'profile-dose-history-unit', 'profile-dose-history-note', 'profile-dose-history-list',
      'profile-ampoules-opened', 'profile-ampoules-finished', 'profile-ampoules-used', 'profile-ampoule-active-remaining', 'profile-ampoule-stats-note',
      'profile-doctor-report-button', 'profile-doctor-export-button',
      'injection-order-summary', 'injection-order-list', 'injection-order-side', 'injection-order-site',
      'injection-order-add-button', 'injection-order-reset-button', 'injection-order-warning',
      'settings-layout', 'settings-category-list', 'settings-section-back-button', 'settings-panels', 'save-ampoule-settings-button',
      'security-storage-status', 'security-pin-status', 'security-pin-form', 'security-current-pin-wrap',
      'security-current-pin', 'security-new-pin', 'security-confirm-pin', 'security-pin-submit-button',
      'security-remove-pin-button', 'security-biometric-status', 'security-biometric-button', 'security-auto-lock',
      'security-lock-now-button', 'security-startup-cover', 'security-startup-message', 'security-privacy-cover',
      'security-lock-screen', 'security-unlock-form', 'security-unlock-pin', 'security-unlock-message',
      'security-unlock-error', 'security-unlock-biometric', 'check-update-button',
      'update-status', 'settings-version-label', 'pwa-maintenance-controls', 'pwa-worker-status',
      'pwa-cache-status', 'pwa-online-status', 'pwa-install-status', 'refresh-pwa-resources-button',
      'apply-pwa-update-button', 'theme-mode-control', 'theme-system',
      'theme-light', 'theme-dark', 'theme-elegant', 'theme-amber',
      'theme-silver', 'theme-lavender', 'theme-status'
    ];
    ids.forEach((id) => { el[id] = document.getElementById(id); });
  }

  function bindEvents() {
    bindSetupWizardEvents();
    document.querySelectorAll('[data-view]').forEach((button) => {
      button.addEventListener('click', () => switchView(button.dataset.view));
    });

    document.querySelectorAll('[data-go-home]').forEach((button) => {
      button.addEventListener('click', () => switchView('today'));
    });

    document.querySelectorAll('[data-open-entry]').forEach((button) => {
      button.addEventListener('click', () => openEntryForDate(localDateISO()));
    });

    el['date-chip'].addEventListener('click', () => openEntryDialog(quickDraft.id || null, quickDraft, 'entry-date'));
    el['place-field'].addEventListener('click', openPlacePicker);
    el['dose-chip'].addEventListener('click', () => openEntryDialog(quickDraft.id || null, quickDraft, 'entry-dose'));
    el['time-chip'].addEventListener('click', () => openEntryDialog(quickDraft.id || null, quickDraft, 'entry-time'));
    el['place-picker-options'].addEventListener('click', handlePlacePickerSelection);
    el['place-picker-edit-button'].addEventListener('click', openPlaceDetailsFromPicker);
    el['place-picker-close-button'].addEventListener('click', closePlacePicker);
    el['place-picker-dialog'].addEventListener('click', (event) => {
      if (event.target === el['place-picker-dialog']) closePlacePicker();
    });
    el['recommended-save-button'].addEventListener('click', confirmRecommendedInjection);
    el['recommended-edit-button'].addEventListener('click', openRecommendedEntryEditor);
    el['recommended-skip-button'].addEventListener('click', confirmSkippedToday);
    el['recommended-manual-button'].addEventListener('click', () =>
      openSettingsSection('ampoules')
    );
    el['ampoule-quick-form'].addEventListener('submit', saveQuickAmpouleSettings);
    el['ampoule-quick-close-button'].addEventListener('click', closeQuickAmpouleDialog);
    el['ampoule-quick-new-button'].addEventListener('click', startNewAmpouleFromQuickDialog);
    el['ampoule-quick-advanced-button'].addEventListener('click', () => {
      closeQuickAmpouleDialog();
      openSettingsSection('ampoules', { focus: false });
    });
    el['ampoule-quick-dialog'].addEventListener('click', (event) => {
      if (event.target === el['ampoule-quick-dialog']) closeQuickAmpouleDialog();
    });
    el['ampoule-start-main-button'].addEventListener('click', setAmpouleStartToday);
    el['today-dose-decrease'].addEventListener('click', () => adjustTodayDose(-1));
    el['today-dose-increase'].addEventListener('click', () => adjustTodayDose(1));
    el['today-undo-button'].addEventListener('click', undoLastEntryOperation);
    el['today-reminder-button'].addEventListener('click', () => openSettingsSection('reminders'));
    el['voice-button'].addEventListener('click', toggleVoiceRecognition);
    el['save-button'].addEventListener('click', saveQuickDraft);
    el['skip-button'].addEventListener('click', confirmSkippedToday);
    el['use-suggestion-button'].addEventListener('click', useSuggestedPlace);

    el['entry-form'].addEventListener('submit', handleEntrySubmit);
    el['dialog-close-button'].addEventListener('click', closeEntryDialog);
    el['dialog-cancel-button'].addEventListener('click', closeEntryDialog);
    el['delete-entry-button'].addEventListener('click', deleteEntryFromDialog);
    el['entry-status'].addEventListener('change', updateEntryRequirements);
    el['entry-dialog'].addEventListener('click', (event) => {
      if (event.target === el['entry-dialog']) closeEntryDialog();
    });

    el['calendar-prev'].addEventListener('click', () => changeCalendarMonth(-1));
    el['calendar-next'].addEventListener('click', () => changeCalendarMonth(1));
    el['calendar-today-button'].addEventListener('click', goToCalendarToday);
    el['add-for-selected-day'].addEventListener('click', openOrEditSelectedDay);
    el['calendar-grid'].addEventListener('keydown', handleCalendarKeydown);
    el['calendar-profile-filter'].addEventListener('change', handleCalendarProfileScopeChange);

    el['history-profile-filter'].addEventListener('change', handleHistoryProfileScopeChange);
    [el['history-search'], el['status-filter'], el['site-filter'], el['history-correction-filter']].forEach((control) => {
      control.addEventListener('input', renderHistory);
      control.addEventListener('change', renderHistory);
    });
    el['history-clear-filters'].addEventListener('click', clearHistoryFilters);
    el['history-list'].addEventListener('click', handleHistoryAction);
    el['selected-day-entries'].addEventListener('click', handleDayDetailsAction);

    el['today-profile-switcher'].addEventListener('click', handleTodayProfileSwitcherClick);
    el['all-profiles-list'].addEventListener('click', handleAllProfilesDashboardClick);

    el['active-profile-button'].addEventListener('click', openProfilesDialog);
    el['manage-profiles-button'].addEventListener('click', openProfilesDialog);
    el['profile-open-treatment-button'].addEventListener('click', () => openSettingsSection('treatment'));
    el['profile-medical-form'].addEventListener('submit', saveProfileMedical);
    el['profile-measurement-form'].addEventListener('submit', saveProfileMeasurement);
    el['profile-measurement-list'].addEventListener('click', handleProfileMeasurementAction);
    el['profile-dose-history-form'].addEventListener('submit', saveProfileDoseHistoryEntry);
    el['profile-dose-history-list'].addEventListener('click', handleProfileDoseHistoryAction);
    el['profile-doctor-report-button'].addEventListener('click', () => prepareProfileDoctorReport('preview'));
    el['profile-doctor-export-button'].addEventListener('click', () => prepareProfileDoctorReport('export'));
    el['profiles-dialog-close-button'].addEventListener('click', closeProfilesDialog);
    el['profiles-dialog'].addEventListener('click', (event) => {
      if (event.target === el['profiles-dialog']) closeProfilesDialog();
    });
    el['profiles-dialog'].addEventListener('cancel', (event) => {
      event.preventDefault();
      closeProfilesDialog();
    });
    el['profiles-list'].addEventListener('click', handleProfilesListAction);
    el['add-profile-button'].addEventListener('click', () => openProfileEditor());
    el['profile-editor-form'].addEventListener('submit', saveProfileEditor);
    el['profile-editor-cancel-button'].addEventListener('click', closeProfileEditor);
    el['profile-editor-close-button'].addEventListener('click', closeProfileEditor);
    el['profile-editor-dialog'].addEventListener('click', (event) => {
      if (event.target === el['profile-editor-dialog']) closeProfileEditor();
    });
    el['profile-editor-dialog'].addEventListener('cancel', (event) => {
      event.preventDefault();
      closeProfileEditor();
    });
    el['profile-icon-options'].addEventListener('click', handleProfileIconSelection);
    el['profile-color-options'].addEventListener('click', handleProfileColorSelection);
    el['profile-delete-close-button'].addEventListener('click', closeProfileDeleteDialog);
    el['profile-delete-cancel-button'].addEventListener('click', closeProfileDeleteDialog);
    el['profile-delete-confirm-button'].addEventListener('click', confirmProfileDeletion);
    el['profile-delete-input'].addEventListener('input', updateProfileDeleteButton);

    el['injection-order-list'].addEventListener('click', handleInjectionOrderAction);
    el['injection-order-list'].addEventListener('change', handleInjectionOrderToggle);
    el['injection-order-list'].addEventListener('dragstart', handleInjectionOrderDragStart);
    el['injection-order-list'].addEventListener('dragover', handleInjectionOrderDragOver);
    el['injection-order-list'].addEventListener('drop', handleInjectionOrderDrop);
    el['injection-order-list'].addEventListener('dragend', handleInjectionOrderDragEnd);
    el['injection-order-list'].addEventListener('pointerdown', handleInjectionOrderPointerDown);
    el['injection-order-list'].addEventListener('pointermove', handleInjectionOrderPointerMove);
    el['injection-order-list'].addEventListener('pointerup', handleInjectionOrderPointerUp);
    el['injection-order-list'].addEventListener('pointercancel', handleInjectionOrderPointerCancel);
    el['injection-order-list'].addEventListener('lostpointercapture', handleInjectionOrderPointerCancel);
    el['injection-order-add-button'].addEventListener('click', addInjectionOrderFromSettings);
    el['injection-order-reset-button'].addEventListener('click', resetInjectionOrderFromSettings);
    el['settings-category-list'].addEventListener('click', handleSettingsCategoryClick);
    el['settings-section-back-button'].addEventListener('click', () => showSettingsOverview());
    window.addEventListener?.('resize', handleSettingsLayoutChange);
    el['profile-delete-dialog'].addEventListener('click', (event) => {
      if (event.target === el['profile-delete-dialog']) closeProfileDeleteDialog();
    });
    el['profile-delete-dialog'].addEventListener('cancel', (event) => {
      event.preventDefault();
      closeProfileDeleteDialog();
    });

    el['save-settings-button'].addEventListener('click', saveSettings);
    el['save-ampoule-settings-button'].addEventListener('click', saveAmpouleSettings);
    el['save-voice-settings-button'].addEventListener('click', saveVoiceSettings);
    el['ampoule-start-today-button'].addEventListener('click', setAmpouleStartToday);
    el['ampoule-new-button'].addEventListener('click', startNewAmpoule);
    el['ampoule-list'].addEventListener('click', handleAmpouleListAction);
    el['save-reminder-button'].addEventListener('click', saveReminderSettings);
    el['request-notification-button'].addEventListener('click', requestNotificationPermission);
    el['test-notification-button'].addEventListener('click', testReminderNotification);
    el['refresh-reminder-diagnostics-button'].addEventListener('click', () =>
      refreshReminderDiagnostics({ announce: true })
    );
    el['open-notification-settings-button'].addEventListener(
      'click',
      openReminderNotificationSettings
    );
    el['request-exact-alarm-button'].addEventListener(
      'click',
      requestReminderExactAlarmPermission
    );
    [el['report-profile-filter'], el['report-date-from'], el['report-date-to'], el['report-include-ampoules']].forEach((control) => {
      control.addEventListener('input', handleReportConfigurationChange);
      control.addEventListener('change', handleReportConfigurationChange);
    });
    el['report-preview-button'].addEventListener('click', openReportPreview);
    el['export-report-button'].addEventListener('click', openExportReportPanel);
    el['backup-panel-button'].addEventListener('click', openBackupPanel);
    el['report-preview-close-button'].addEventListener('click', () => closeDataDialog(el['report-preview-dialog']));
    el['export-report-close-button'].addEventListener('click', () => closeDataDialog(el['export-report-dialog']));
    el['backup-close-button'].addEventListener('click', closeBackupPanel);
    el['report-print-button'].addEventListener('click', printReportPreview);
    el['export-pdf-button'].addEventListener('click', async () => {
      if (await exportPdf()) closeDataDialog(el['export-report-dialog']);
    });
    el['export-word-button'].addEventListener('click', () => {
      if (exportWord()) closeDataDialog(el['export-report-dialog']);
    });
    el['export-json-button'].addEventListener('click', exportJson);
    el['export-profile-json-button'].addEventListener('click', exportActiveProfileJson);
    el['export-csv-button'].addEventListener('click', () => {
      if (exportCsv()) closeDataDialog(el['export-report-dialog']);
    });
    el['import-button'].addEventListener('click', () => el['import-file'].click());
    el['restore-auto-backup-button'].addEventListener('click', restoreAutomaticImportBackup);
    el['import-confirm-button'].addEventListener('click', confirmPendingImport);
    el['import-cancel-button'].addEventListener('click', clearPendingImportPreview);
    el['import-file'].addEventListener('change', importJson);
    el['clear-data-button'].addEventListener('click', clearAllEntries);

    [el['report-preview-dialog'], el['export-report-dialog'], el['backup-dialog']].forEach((dialog) => {
      dialog.addEventListener('click', (event) => {
        if (event.target !== dialog) return;
        if (dialog === el['backup-dialog']) closeBackupPanel();
        else closeDataDialog(dialog);
      });
      dialog.addEventListener('close', () => {
        if (dialog === el['backup-dialog']) {
          pendingImportPreview = null;
          renderImportPreview();
        }
        returnToDataSection();
      });
    });

    el['permission-microphone-button'].addEventListener('click', requestMicrophonePermission);
    el['permission-notification-button'].addEventListener('click', requestNotificationPermission);
    el['permission-storage-button'].addEventListener('click', requestPersistentStorage);
    el['permissions-finish-button'].addEventListener('click', finishPermissionsOnboarding);
    el['permissions-skip-button'].addEventListener('click', skipPermissionsOnboarding);
    el['open-permissions-button'].addEventListener('click', openPermissionsDialog);
    el['pwa-install-confirm-button'].addEventListener('click', confirmFirstRunPwaInstall);
    el['pwa-install-later-button'].addEventListener('click', postponeFirstRunPwaInstall);
    el['pwa-install-dialog'].addEventListener('cancel', (event) => {
      event.preventDefault();
      postponeFirstRunPwaInstall();
    });
    el['permissions-dialog'].addEventListener('cancel', (event) => {
      if (!isPermissionsOnboardingCompleted()) {
        event.preventDefault();
        showToast('Wybierz zgody albo użyj przycisku „Pomiń na razie”.', 'error');
      }
    });

    el['check-update-button'].addEventListener('click', checkForUpdates);
    el['refresh-pwa-resources-button'].addEventListener('click', refreshPwaResources);
    el['apply-pwa-update-button'].addEventListener('click', applyPwaUpdate);

    [el['header-install-button'], el['desktop-install-button'], el['settings-install-button']].forEach((button) => {
      button.addEventListener('click', installPwa);
    });

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      deferredInstallPrompt = event;
      updateOnlineInstallState();
      if (pwaInstallQuestionPending) showFirstRunPwaInstallQuestion();
    });
    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      updateOnlineInstallState();
      markPwaInstallQuestionCompleted();
      if (el['pwa-install-dialog']?.open) el['pwa-install-dialog'].close();
      showToast('Aplikacja została zainstalowana.', 'success');
    });

    document.addEventListener('keydown', handleGlobalKeyboard);
    window.addEventListener('focus', handleAppResume);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') handleAppResume();
    });
    window.addEventListener('hashchange', () => switchView(viewFromHash(), { updateHash: false, focus: false, smooth: false }));
  }
function createDefaultData() {
  return {
    version: DATA_SCHEMA_VERSION,
    appSettings: {
      security: defaultSecuritySettings(),
      appearance: defaultAppearanceSettings(),
    },
    appMeta: structuredCloneSafe(DEFAULT_APP_META),
    activeProfileId: DEFAULT_PROFILE_ID,
    profiles: [createDefaultProfile()],
  };
}

function createDefaultProfile(overrides = {}) {
  const createdAt = isValidDateTime(overrides.createdAt)
    ? overrides.createdAt
    : new Date().toISOString();
  return {
    id: sanitizeProfileId(overrides.id) || DEFAULT_PROFILE_ID,
    name: sanitizeProfileName(overrides.name) || DEFAULT_PROFILE_NAME,
    icon: sanitizeProfileIcon(overrides.icon),
    color: sanitizeProfileColor(overrides.color),
    archivedAt: isValidDateTime(overrides.archivedAt) ? overrides.archivedAt : '',
    createdAt,
    updatedAt: isValidDateTime(overrides.updatedAt) ? overrides.updatedAt : '',
    settings: sanitizeSettings(overrides.settings),
    meta: sanitizeProfileMeta(overrides.meta),
    medical: sanitizeProfileMedical(overrides.medical),
    measurements: sanitizeProfileMeasurements(overrides.measurements),
    doseHistory: sanitizeProfileDoseHistory(overrides.doseHistory),
    injectionOrder: sanitizeInjectionOrder(overrides.injectionOrder),
    ampoules: Array.isArray(overrides.ampoules) ? overrides.ampoules : [],
    activeAmpouleId: typeof overrides.activeAmpouleId === 'string' ? overrides.activeAmpouleId : '',
    entries: Array.isArray(overrides.entries) ? overrides.entries : [],
  };
}

function createDefaultInjectionOrder() {
  return ROTATION.map(([side, site], index) => ({
    id: `rotation-${index + 1}`,
    side,
    site,
    enabled: true,
  }));
}

function loadData() {
  const primaryRaw = safeStorageGet(STORAGE_KEY);
  const backupRaw = safeStorageGet(BACKUP_STORAGE_KEY);

  for (const [raw, source] of [
    [primaryRaw, 'głównej pamięci'],
    [backupRaw, 'kopii zapasowej'],
  ]) {
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      const result = normalizeStoredData(parsed);
      if (source === 'kopii zapasowej') {
        startupWarnings.push(
          'Odzyskano dane z lokalnej kopii zapasowej, ponieważ główny zapis był niedostępny lub uszkodzony.'
        );
      }
      if (result.removedDuplicates > 0) {
        safeStorageSet(BACKUP_STORAGE_KEY, raw);
        startupWarnings.push(
          `Wykryto ${result.removedDuplicates} zduplikowanych wpisów. Zachowano po jednym, najnowszym wpisie dla każdego dnia i profilu.`
        );
      }
      if (result.migratedFromLegacy || result.upgradedSchema) {
        safeStorageSet(BACKUP_STORAGE_KEY, raw);
        if (safeStorageSet(STORAGE_KEY, JSON.stringify(result.data))) {
          startupWarnings.push(
            result.migratedFromLegacy
              ? 'Dane zostały automatycznie dostosowane do obsługi profili. Dotychczasową historię przypisano do profilu „Profil 1”.'
              : 'Dane profili zostały automatycznie zaktualizowane do nowej wersji.'
          );
        }
      }
      return result.data;
    } catch (error) {
      console.error(`Nie udało się odczytać danych z ${source}:`, error);
    }
  }

  if (primaryRaw || backupRaw)
    startupWarnings.push(
      'Nie udało się odczytać zapisanej historii. Uruchomiono pusty dzienniczek.'
    );
  return structuredCloneSafe(defaultData);
}

function normalizeStoredData(parsed) {
  const result = Array.isArray(parsed?.profiles)
    ? normalizeProfileBasedData(parsed)
    : migrateLegacyStoredData(parsed);
  result.data = attachActiveProfileAliases(result.data);
  return result;
}

function normalizeProfileBasedData(parsed) {
  const usedIds = new Set();
  let removedDuplicates = 0;
  const profiles = parsed.profiles.map((profile, index) => {
    const result = normalizeProfile(profile, index, usedIds);
    removedDuplicates += result.removedDuplicates;
    return result.profile;
  });

  if (!profiles.length) profiles.push(createDefaultProfile());
  let availableProfiles = profiles.filter((profile) => !profile.archivedAt);
  if (!availableProfiles.length) {
    profiles[0].archivedAt = '';
    availableProfiles = [profiles[0]];
  }
  const requestedActiveId = sanitizeProfileId(parsed.activeProfileId);
  const activeProfileId = availableProfiles.some((profile) => profile.id === requestedActiveId)
    ? requestedActiveId
    : availableProfiles[0].id;

  const appMeta = sanitizeAppMeta(parsed.appMeta || parsed.meta);
  if (typeof (parsed.appMeta || parsed.meta)?.setupCompleted !== 'boolean') {
    appMeta.setupCompleted = profiles.some(
      (profile) =>
        profile.entries.length ||
        profile.ampoules.length ||
        profile.name !== DEFAULT_PROFILE_NAME
    );
  }

  return {
    removedDuplicates,
    migratedFromLegacy: false,
    upgradedSchema: Number(parsed.version) !== DATA_SCHEMA_VERSION,
    data: {
      version: DATA_SCHEMA_VERSION,
      appSettings: sanitizeAppSettings(parsed.appSettings),
      appMeta,
      activeProfileId,
      profiles,
    },
  };
}

function migrateLegacyStoredData(parsed = {}) {
  const entriesInput = Array.isArray(parsed?.entries) ? parsed.entries : [];
  const sanitized = entriesInput.map(sanitizeEntry).filter(Boolean);
  const { entries, removedDuplicates } = keepOneEntryPerDate(sanitized);
  const settings = sanitizeSettings(parsed?.settings);
  const storedAmpoules = Array.isArray(parsed?.ampoules)
    ? parsed.ampoules.map(sanitizeAmpoule).filter(Boolean)
    : [];
  const migrated = storedAmpoules.length
    ? normalizeAmpouleCollection(storedAmpoules, entries, parsed?.activeAmpouleId)
    : migrateLegacyAmpoules(entries, settings);
  const legacyMeta = sanitizeMeta(parsed?.meta);
  const profile = createDefaultProfile({
    id: DEFAULT_PROFILE_ID,
    name: DEFAULT_PROFILE_NAME,
    settings,
    meta: { lastReminderDate: legacyMeta.lastReminderDate },
    ampoules: migrated.ampoules,
    activeAmpouleId: migrated.activeAmpouleId,
    entries: migrated.entries,
  });

  return {
    removedDuplicates,
    migratedFromLegacy: true,
    upgradedSchema: true,
    data: {
      version: DATA_SCHEMA_VERSION,
      appSettings: {
        security: defaultSecuritySettings(),
        appearance: defaultAppearanceSettings(),
      },
      appMeta: { onboardingCompleted: legacyMeta.onboardingCompleted, setupCompleted: true },
      activeProfileId: profile.id,
      profiles: [profile],
    },
  };
}

function normalizeProfile(profileInput, index, usedIds) {
  const source = profileInput && typeof profileInput === 'object' ? profileInput : {};
  let id = sanitizeProfileId(source.id) || `profile-${index + 1}`;
  if (usedIds.has(id)) {
    const baseId = id;
    let suffix = 2;
    while (usedIds.has(`${baseId}-${suffix}`)) suffix += 1;
    id = `${baseId}-${suffix}`;
  }
  usedIds.add(id);

  const entriesInput = Array.isArray(source.entries) ? source.entries : [];
  const sanitizedEntries = entriesInput.map(sanitizeEntry).filter(Boolean);
  const { entries, removedDuplicates } = keepOneEntryPerDate(sanitizedEntries);
  const settings = sanitizeSettings(source.settings);
  const storedAmpoules = Array.isArray(source.ampoules)
    ? source.ampoules.map(sanitizeAmpoule).filter(Boolean)
    : [];
  const migrated = storedAmpoules.length
    ? normalizeAmpouleCollection(storedAmpoules, entries, source.activeAmpouleId)
    : migrateLegacyAmpoules(entries, settings);

  return {
    removedDuplicates,
    profile: {
      id,
      name: sanitizeProfileName(source.name) || `Profil ${index + 1}`,
      icon: sanitizeProfileIcon(source.icon),
      color: sanitizeProfileColor(source.color),
      archivedAt: isValidDateTime(source.archivedAt) ? source.archivedAt : '',
      createdAt: isValidDateTime(source.createdAt) ? source.createdAt : new Date().toISOString(),
      updatedAt: isValidDateTime(source.updatedAt) ? source.updatedAt : '',
      settings,
      meta: sanitizeProfileMeta(source.meta),
      medical: sanitizeProfileMedical(source.medical),
      measurements: sanitizeProfileMeasurements(source.measurements),
      doseHistory: sanitizeProfileDoseHistory(source.doseHistory),
      injectionOrder: sanitizeInjectionOrder(source.injectionOrder),
      ampoules: migrated.ampoules,
      activeAmpouleId: migrated.activeAmpouleId,
      entries: migrated.entries,
    },
  };
}

function attachActiveProfileAliases(container) {
  if (!container || typeof container !== 'object') container = structuredCloneSafe(defaultData);
  if (!Array.isArray(container.profiles) || !container.profiles.length)
    container.profiles = [createDefaultProfile()];
  let availableProfiles = container.profiles.filter((profile) => !profile.archivedAt);
  if (!availableProfiles.length) {
    container.profiles[0].archivedAt = '';
    availableProfiles = [container.profiles[0]];
  }
  if (!availableProfiles.some((profile) => profile.id === container.activeProfileId)) {
    container.activeProfileId = availableProfiles[0].id;
  }

  const metaFacade = {};
  Object.defineProperties(metaFacade, {
    onboardingCompleted: {
      enumerable: true,
      get: () => Boolean(container.appMeta?.onboardingCompleted),
      set: (value) => {
        if (!container.appMeta || typeof container.appMeta !== 'object') container.appMeta = {};
        container.appMeta.onboardingCompleted = Boolean(value);
      },
    },
    setupCompleted: {
      enumerable: true,
      get: () => Boolean(container.appMeta?.setupCompleted),
      set: (value) => {
        if (!container.appMeta || typeof container.appMeta !== 'object') container.appMeta = {};
        container.appMeta.setupCompleted = Boolean(value);
      },
    },
    lastReminderDate: {
      enumerable: true,
      get: () => getActiveProfile(container).meta.lastReminderDate,
      set: (value) => {
        getActiveProfile(container).meta.lastReminderDate = isValidIsoDate(value) ? value : '';
      },
    },
  });

  Object.defineProperties(container, {
    settings: {
      configurable: true,
      get: () => getActiveProfile(container).settings,
      set: (value) => {
        getActiveProfile(container).settings = sanitizeSettings(value);
      },
    },
    meta: {
      configurable: true,
      get: () => metaFacade,
      set: (value) => {
        const sanitized = sanitizeMeta(value);
        container.appMeta = {
          onboardingCompleted: sanitized.onboardingCompleted,
          setupCompleted: sanitized.setupCompleted,
        };
        getActiveProfile(container).meta = { lastReminderDate: sanitized.lastReminderDate };
      },
    },
    injectionOrder: {
      configurable: true,
      get: () => getActiveProfile(container).injectionOrder,
      set: (value) => {
        getActiveProfile(container).injectionOrder = sanitizeInjectionOrder(value);
      },
    },
    ampoules: {
      configurable: true,
      get: () => getActiveProfile(container).ampoules,
      set: (value) => {
        getActiveProfile(container).ampoules = Array.isArray(value) ? value : [];
      },
    },
    activeAmpouleId: {
      configurable: true,
      get: () => getActiveProfile(container).activeAmpouleId,
      set: (value) => {
        getActiveProfile(container).activeAmpouleId = typeof value === 'string' ? value : '';
      },
    },
    entries: {
      configurable: true,
      get: () => getActiveProfile(container).entries,
      set: (value) => {
        getActiveProfile(container).entries = Array.isArray(value) ? value : [];
      },
    },
  });
  return container;
}
function sanitizeProfileMedical(medical = {}) {
  const source =
    medical && typeof medical === 'object' && !Array.isArray(medical) ? medical : {};
  return {
    birthDate:
      isValidIsoDate(source.birthDate) && source.birthDate <= localDateISO()
        ? source.birthDate
        : '',
    doctorName: sanitizeProfileHealthText(source.doctorName, 120),
    clinicName: sanitizeProfileHealthText(source.clinicName, 160),
    medicationName: sanitizeProfileHealthText(source.medicationName, 160),
    diagnosis: sanitizeProfileHealthText(source.diagnosis, MAX_PROFILE_MEDICAL_TEXT_LENGTH),
    notes: sanitizeProfileHealthText(source.notes, MAX_PROFILE_MEDICAL_TEXT_LENGTH),
  };
}

function sanitizeProfileHealthText(value, maxLength) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function normalizeHealthDecimal(value, minimum, maximum) {
  const cleaned = String(value ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return '';
  const number = Number(cleaned);
  if (!Number.isFinite(number) || number < minimum || number > maximum) return '';
  return String(number).replace('.', ',');
}

function sanitizeProfileMeasurement(measurement) {
  if (!measurement || typeof measurement !== 'object' || Array.isArray(measurement)) return null;
  const id = sanitizeProfileHealthRecordId(measurement.id);
  const date =
    isValidIsoDate(measurement.date) && measurement.date <= localDateISO()
      ? measurement.date
      : '';
  const heightCm = normalizeHealthDecimal(measurement.heightCm, 30, 250);
  const weightKg = normalizeHealthDecimal(measurement.weightKg, 1, 300);
  if (!id || !date || (!heightCm && !weightKg)) return null;
  return {
    id,
    date,
    heightCm,
    weightKg,
    note: sanitizeProfileHealthText(measurement.note, MAX_NOTE_LENGTH),
    createdAt: isValidDateTime(measurement.createdAt)
      ? measurement.createdAt
      : new Date(`${date}T12:00:00`).toISOString(),
    updatedAt: isValidDateTime(measurement.updatedAt) ? measurement.updatedAt : '',
  };
}

function sanitizeProfileMeasurements(measurements) {
  if (!Array.isArray(measurements)) return [];
  const byDate = new Map();
  measurements.slice(0, MAX_PROFILE_MEASUREMENTS).forEach((measurement) => {
    const sanitized = sanitizeProfileMeasurement(measurement);
    if (!sanitized) return;
    const current = byDate.get(sanitized.date);
    if (!current || profileHealthFreshness(sanitized) > profileHealthFreshness(current)) {
      byDate.set(sanitized.date, sanitized);
    }
  });
  return [...byDate.values()].sort((left, right) => right.date.localeCompare(left.date));
}

function sanitizeProfileDoseChange(change) {
  if (!change || typeof change !== 'object' || Array.isArray(change)) return null;
  const id = sanitizeProfileHealthRecordId(change.id);
  const date =
    isValidIsoDate(change.date) && change.date <= localDateISO() ? change.date : '';
  const dose = normalizeDose(change.dose);
  const unit = ALLOWED_UNITS.has(change.unit) ? change.unit : '';
  if (!id || !date || !dose || !unit) return null;
  return {
    id,
    date,
    dose,
    unit,
    note: sanitizeProfileHealthText(change.note, MAX_NOTE_LENGTH),
    createdAt: isValidDateTime(change.createdAt)
      ? change.createdAt
      : new Date(`${date}T12:00:00`).toISOString(),
    updatedAt: isValidDateTime(change.updatedAt) ? change.updatedAt : '',
  };
}

function sanitizeProfileDoseHistory(history) {
  if (!Array.isArray(history)) return [];
  const byDate = new Map();
  history.slice(0, MAX_PROFILE_DOSE_CHANGES).forEach((change) => {
    const sanitized = sanitizeProfileDoseChange(change);
    if (!sanitized) return;
    const current = byDate.get(sanitized.date);
    if (!current || profileHealthFreshness(sanitized) > profileHealthFreshness(current)) {
      byDate.set(sanitized.date, sanitized);
    }
  });
  return [...byDate.values()].sort((left, right) => right.date.localeCompare(left.date));
}

function sanitizeProfileHealthRecordId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value) ? value : '';
}

function profileHealthFreshness(record) {
  return record.updatedAt || record.createdAt || `${record.date}T00:00:00`;
}

function upsertProfileMeasurement(profile, measurement) {
  const existing = profile.measurements.find((item) => item.date === measurement.date) || null;
  const sanitized = sanitizeProfileMeasurement({
    ...measurement,
    id: existing?.id || measurement.id || createId(),
    createdAt: existing?.createdAt || measurement.createdAt || new Date().toISOString(),
    updatedAt: existing ? new Date().toISOString() : '',
  });
  if (!sanitized) return null;
  profile.measurements = sanitizeProfileMeasurements([
    sanitized,
    ...profile.measurements.filter((item) => item.date !== sanitized.date),
  ]);
  return sanitized;
}

function upsertProfileDoseChange(profile, change) {
  const existing = profile.doseHistory.find((item) => item.date === change.date) || null;
  const sanitized = sanitizeProfileDoseChange({
    ...change,
    id: existing?.id || change.id || createId(),
    createdAt: existing?.createdAt || change.createdAt || new Date().toISOString(),
    updatedAt: existing ? new Date().toISOString() : '',
  });
  if (!sanitized) return null;
  profile.doseHistory = sanitizeProfileDoseHistory([
    sanitized,
    ...profile.doseHistory.filter((item) => item.date !== sanitized.date),
  ]);
  return sanitized;
}

function getLatestProfileMeasurements(profile) {
  const measurements = sanitizeProfileMeasurements(profile?.measurements);
  return {
    height: measurements.find((measurement) => Boolean(measurement.heightCm)) || null,
    weight: measurements.find((measurement) => Boolean(measurement.weightKg)) || null,
  };
}

function buildProfileRegularityStats(profile, requestedDays = 30, endDate = localDateISO()) {
  const days = Math.min(90, Math.max(7, Number.parseInt(requestedDays, 10) || 30));
  const validEnd = isValidIsoDate(endDate) ? endDate : localDateISO();
  const end = parseISODate(validEnd);
  const rollingStart = new Date(end);
  rollingStart.setDate(rollingStart.getDate() - days + 1);
  let startIso = localDateISO(rollingStart);
  const entryDates = (profile?.entries || []).map((entry) => entry.date).filter(isValidIsoDate).sort();
  const profileStart = entryDates[0] || String(profile?.createdAt || '').slice(0, 10);
  if (isValidIsoDate(profileStart) && profileStart > startIso && profileStart <= validEnd) {
    startIso = profileStart;
  }

  const byDate = new Map((profile?.entries || []).map((entry) => [entry.date, entry]));
  const timeline = [];
  const cursor = parseISODate(startIso);
  while (localDateISO(cursor) <= validEnd && timeline.length < days) {
    const date = localDateISO(cursor);
    const entry = byDate.get(date);
    timeline.push({ date, status: entry?.status || 'missing' });
    cursor.setDate(cursor.getDate() + 1);
  }
  if (!timeline.length) timeline.push({ date: validEnd, status: 'missing' });
  const given = timeline.filter((day) => day.status === 'given').length;
  const skipped = timeline.filter((day) => day.status === 'skipped').length;
  const missing = timeline.length - given - skipped;
  return {
    days: timeline,
    totalDays: timeline.length,
    given,
    skipped,
    missing,
    regularityPercent: Math.round((given / timeline.length) * 100),
    documentedPercent: Math.round(((given + skipped) / timeline.length) * 100),
    from: timeline[0].date,
    to: timeline.at(-1).date,
  };
}

function buildProfileAmpouleUsageStats(profile) {
  const ampoules = Array.isArray(profile?.ampoules) ? profile.ampoules : [];
  const entries = Array.isArray(profile?.entries) ? profile.entries : [];
  const hasActiveAmpoule = ampoules.some(
    (ampoule) => ampoule.id === profile?.activeAmpouleId && ampoule.status !== 'finished'
  );
  const usedByAmpoule = new Map();
  let registeredUsedMl = 0;
  let measuredDoses = 0;
  entries.forEach((entry) => {
    if (entry.status !== 'given') return;
    const doseMl = decimalToNumber(entry.ampouleDoseMl);
    if (!doseMl) return;
    registeredUsedMl += doseMl;
    measuredDoses += 1;
    if (entry.ampouleId) {
      usedByAmpoule.set(entry.ampouleId, (usedByAmpoule.get(entry.ampouleId) || 0) + doseMl);
    }
  });
  let remainingMl = 0;
  let activeRemainingMl = 0;
  ampoules.forEach((ampoule) => {
    const remaining = Math.max(
      0,
      decimalToNumber(ampoule.volumeMl) - (usedByAmpoule.get(ampoule.id) || 0)
    );
    remainingMl += remaining;
    if (ampoule.id === profile.activeAmpouleId) activeRemainingMl = remaining;
  });
  return {
    opened: ampoules.length,
    finished: ampoules.filter((ampoule) => ampoule.status === 'finished').length,
    registeredUsedMl,
    remainingMl,
    activeRemainingMl,
    hasActiveAmpoule,
    measuredDoses,
  };
}
const THEME_PRESENTATION = Object.freeze({
  light: Object.freeze({ label: 'Jasny', colorScheme: 'light', themeColor: '#0c857b' }),
  dark: Object.freeze({ label: 'Ciemny', colorScheme: 'dark', themeColor: '#0b2529' }),
  elegant: Object.freeze({
    label: 'Elegancki',
    colorScheme: 'dark',
    themeColor: '#1b1e21',
  }),
  amber: Object.freeze({
    label: 'Bursztynowy',
    colorScheme: 'light',
    themeColor: '#a95600',
  }),
  silver: Object.freeze({
    label: 'Srebrny',
    colorScheme: 'light',
    themeColor: '#526874',
  }),
  lavender: Object.freeze({
    label: 'Lawendowy',
    colorScheme: 'light',
    themeColor: '#6a55a3',
  }),
});
const FONT_SIZE_LABELS = Object.freeze({
  small: 'Mała',
  standard: 'Standardowa',
  large: 'Duża',
  xlarge: 'Bardzo duża',
});
const FONT_STYLE_LABELS = Object.freeze({
  system: 'Systemowa',
  readable: 'Czytelna',
  classic: 'Klasyczna',
});
let themeMediaQuery = null;
let themeMediaListenerBound = false;

function defaultAppearanceSettings() {
  return {
    theme: DEFAULT_THEME_MODE,
    fontSize: DEFAULT_FONT_SIZE,
    fontStyle: DEFAULT_FONT_STYLE,
  };
}

function sanitizeAppearanceSettings(settings = {}) {
  const requestedTheme = typeof settings?.theme === 'string' ? settings.theme : '';
  const requestedFontSize = typeof settings?.fontSize === 'string' ? settings.fontSize : '';
  const requestedFontStyle = typeof settings?.fontStyle === 'string' ? settings.fontStyle : '';
  return {
    theme: ALLOWED_THEME_MODES.has(requestedTheme) ? requestedTheme : DEFAULT_THEME_MODE,
    fontSize: ALLOWED_FONT_SIZES.has(requestedFontSize) ? requestedFontSize : DEFAULT_FONT_SIZE,
    fontStyle: ALLOWED_FONT_STYLES.has(requestedFontStyle)
      ? requestedFontStyle
      : DEFAULT_FONT_STYLE,
  };
}

function getAppearanceSettings(container = data) {
  if (!container.appSettings || typeof container.appSettings !== 'object') {
    container.appSettings = {};
  }
  container.appSettings.appearance = sanitizeAppearanceSettings(container.appSettings.appearance);
  return container.appSettings.appearance;
}

function systemPrefersDark() {
  return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches);
}

function resolveTheme(mode = DEFAULT_THEME_MODE) {
  if (mode === 'system') return systemPrefersDark() ? 'dark' : 'light';
  return ALLOWED_THEME_MODES.has(mode) ? mode : 'light';
}

function themeColorScheme(theme) {
  return THEME_PRESENTATION[theme]?.colorScheme || 'light';
}

function applyTypographyPreference(settings = getAppearanceSettings()) {
  const safe = sanitizeAppearanceSettings(settings);
  document.documentElement.dataset.fontSize = safe.fontSize;
  document.documentElement.dataset.fontStyle = safe.fontStyle;
}

function applyThemePreference(mode = getAppearanceSettings().theme) {
  const safeMode = ALLOWED_THEME_MODES.has(mode) ? mode : DEFAULT_THEME_MODE;
  const resolved = resolveTheme(safeMode);
  document.documentElement.dataset.themeMode = safeMode;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = themeColorScheme(resolved);
  applyTypographyPreference();
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute(
      'content',
      THEME_PRESENTATION[resolved]?.themeColor || THEME_PRESENTATION.light.themeColor
    );
  }
  return resolved;
}

function ensureTypographyControls() {
  if (typeof document.getElementById !== 'function') return;
  if (document.getElementById('font-size-control')) return;
  const card = document.querySelector(
    '[data-settings-panel="appearance"] .appearance-settings-card'
  );
  if (!card) return;

  const section = document.createElement('section');
  section.className = 'typography-settings';
  section.setAttribute('aria-labelledby', 'typography-settings-title');
  section.innerHTML = `
    <div class="typography-settings__heading">
      <div>
        <p class="eyebrow">Tekst w programie</p>
        <h3 id="typography-settings-title">Czcionka</h3>
      </div>
      <span id="font-status" class="profile-count-badge">Standardowa · Systemowa</span>
    </div>
    <fieldset id="font-size-control" class="font-option-group">
      <legend>Wielkość czcionki</legend>
      <div class="font-option-grid">
        <label class="font-option"><input id="font-size-small" type="radio" name="font-size" value="small"><strong>Mała</strong><small>90%</small></label>
        <label class="font-option"><input id="font-size-standard" type="radio" name="font-size" value="standard"><strong>Standardowa</strong><small>100%</small></label>
        <label class="font-option"><input id="font-size-large" type="radio" name="font-size" value="large"><strong>Duża</strong><small>112%</small></label>
        <label class="font-option"><input id="font-size-xlarge" type="radio" name="font-size" value="xlarge"><strong>Bardzo duża</strong><small>125%</small></label>
      </div>
    </fieldset>
    <fieldset id="font-style-control" class="font-option-group">
      <legend>Styl czcionki</legend>
      <div class="font-option-grid font-option-grid--styles">
        <label class="font-option"><input id="font-style-system" type="radio" name="font-style" value="system"><strong>Systemowa</strong><small>Zgodna z telefonem</small></label>
        <label class="font-option"><input id="font-style-readable" type="radio" name="font-style" value="readable"><strong>Czytelna</strong><small>Proste kształty liter</small></label>
        <label class="font-option"><input id="font-style-classic" type="radio" name="font-style" value="classic"><strong>Klasyczna</strong><small>Litery szeryfowe</small></label>
      </div>
    </fieldset>
    <div id="font-preview" class="font-preview" aria-live="polite">
      <strong>Przykładowy tekst programu</strong>
      <span>Historia podań, ustawienia i przypomnienia.</span>
    </div>`;

  const guide = card.querySelector('.visual-status-guide');
  if (guide) card.insertBefore(section, guide);
  else card.appendChild(section);
}

function bindThemePreferences() {
  ensureTypographyControls();
  el['theme-mode-control']?.addEventListener('change', handleThemeModeChange);
  document.getElementById?.('font-size-control')?.addEventListener(
    'change',
    handleTypographyChange
  );
  document.getElementById?.('font-style-control')?.addEventListener(
    'change',
    handleTypographyChange
  );
  if (themeMediaListenerBound || !window.matchMedia) return;
  themeMediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
  const listener = () => {
    if (getAppearanceSettings().theme !== 'system') return;
    applyThemePreference('system');
    renderAppearanceSettings();
  };
  if (typeof themeMediaQuery.addEventListener === 'function') {
    themeMediaQuery.addEventListener('change', listener);
  } else {
    themeMediaQuery.addListener?.(listener);
  }
  themeMediaListenerBound = true;
}

function handleThemeModeChange(event) {
  const input = event.target.closest('input[name="theme-mode"]');
  if (!input || !ALLOWED_THEME_MODES.has(input.value)) return;
  getAppearanceSettings().theme = input.value;
  applyThemePreference(input.value);
  if (!persistData()) return;
  renderAppearanceSettings();
  showToast('Wygląd aplikacji został zmieniony.', 'success');
}

function handleTypographyChange(event) {
  const input = event.target.closest('input[name="font-size"], input[name="font-style"]');
  if (!input) return;
  const settings = getAppearanceSettings();
  const previous = { ...settings };

  if (input.name === 'font-size' && ALLOWED_FONT_SIZES.has(input.value)) {
    settings.fontSize = input.value;
  } else if (input.name === 'font-style' && ALLOWED_FONT_STYLES.has(input.value)) {
    settings.fontStyle = input.value;
  } else {
    return;
  }

  applyTypographyPreference(settings);
  if (!persistData()) {
    Object.assign(settings, previous);
    applyTypographyPreference(settings);
    renderAppearanceSettings();
    return;
  }
  renderAppearanceSettings();
  showToast('Ustawienia czcionki zostały zmienione.', 'success');
}

function renderAppearanceSettings() {
  ensureTypographyControls();
  if (!el['theme-mode-control']) return;
  const settings = getAppearanceSettings();
  const mode = settings.theme;
  const control = el[`theme-${mode}`];
  if (control) control.checked = true;
  const resolved = resolveTheme(mode);
  if (el['theme-status']) {
    el['theme-status'].textContent =
      mode === 'system'
        ? `Automatyczny · teraz ${resolved === 'dark' ? 'ciemny' : 'jasny'}`
        : THEME_PRESENTATION[mode]?.label || THEME_PRESENTATION.light.label;
  }

  const sizeControl = document.getElementById?.(`font-size-${settings.fontSize}`);
  const styleControl = document.getElementById?.(`font-style-${settings.fontStyle}`);
  if (sizeControl) sizeControl.checked = true;
  if (styleControl) styleControl.checked = true;
  const fontStatus = document.getElementById?.('font-status');
  if (fontStatus) {
    fontStatus.textContent = `${FONT_SIZE_LABELS[settings.fontSize]} · ${FONT_STYLE_LABELS[settings.fontStyle]}`;
  }
}

function getActiveProfile(container = data) {
  if (!Array.isArray(container.profiles) || !container.profiles.length) {
    container.profiles = [createDefaultProfile()];
    container.activeProfileId = container.profiles[0].id;
  }
  let profile = container.profiles.find(
    (item) => item.id === container.activeProfileId && !item.archivedAt
  );
  if (!profile) {
    profile = container.profiles.find((item) => !item.archivedAt);
    if (!profile) {
      profile = container.profiles[0];
      profile.archivedAt = '';
    }
    container.activeProfileId = profile.id;
  }
  return profile;
}

function setActiveProfileId(profileId, { refresh = false } = {}) {
  const normalizedId = sanitizeProfileId(profileId);
  if (
    !normalizedId ||
    !data.profiles.some((profile) => profile.id === normalizedId && !profile.archivedAt)
  )
    return false;

  const previousProfileId = data.activeProfileId;
  if (previousProfileId !== normalizedId) {
    data.activeProfileId = normalizedId;
    if (!persistData()) {
      data.activeProfileId = previousProfileId;
      return false;
    }
  }

  if (refresh) {
    resetQuickDraftForToday();
    renderAll();
    scheduleDailyReminder();
    syncReminderStateWithServiceWorker();
  }
  return true;
}

function sanitizeProfileId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value) ? value : '';
}

function sanitizeProfileName(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, 60) : '';
}

function sanitizeProfileIcon(value) {
  return ALLOWED_PROFILE_ICONS.has(value) ? value : DEFAULT_PROFILE_ICON;
}

function sanitizeProfileColor(value) {
  return ALLOWED_PROFILE_COLORS.has(value) ? value : DEFAULT_PROFILE_COLOR;
}

function getAvailableProfiles(container = data) {
  return Array.isArray(container.profiles)
    ? container.profiles.filter((profile) => !profile.archivedAt)
    : [];
}

function getArchivedProfiles(container = data) {
  return Array.isArray(container.profiles)
    ? container.profiles.filter((profile) => Boolean(profile.archivedAt))
    : [];
}

function getProfileById(profileId, container = data) {
  const normalizedId = sanitizeProfileId(profileId);
  return normalizedId && Array.isArray(container.profiles)
    ? container.profiles.find((profile) => profile.id === normalizedId) || null
    : null;
}

function createUniqueProfileId(container = data) {
  const used = new Set((container.profiles || []).map((profile) => profile.id));
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const randomPart = globalThis.crypto?.randomUUID
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const id = `profile-${randomPart}`;
    if (!used.has(id)) return id;
  }
  let suffix = 1;
  while (used.has(`profile-${suffix}`)) suffix += 1;
  return `profile-${suffix}`;
}

function isProfileNameTaken(name, ignoredProfileId = '') {
  const normalizedName = normalizeText(sanitizeProfileName(name));
  return data.profiles.some(
    (profile) => profile.id !== ignoredProfileId && normalizeText(profile.name) === normalizedName
  );
}

function addProfileData({ name, icon, color } = {}) {
  const sanitizedName = sanitizeProfileName(name);
  if (!sanitizedName) return { ok: false, reason: 'name-required' };
  if (data.profiles.length >= MAX_PROFILES) return { ok: false, reason: 'limit' };
  if (isProfileNameTaken(sanitizedName)) return { ok: false, reason: 'duplicate-name' };

  const previousActiveId = data.activeProfileId;
  const profile = createDefaultProfile({
    id: createUniqueProfileId(),
    name: sanitizedName,
    icon: sanitizeProfileIcon(icon),
    color: sanitizeProfileColor(color),
  });
  data.profiles.push(profile);
  data.activeProfileId = profile.id;
  if (!persistData()) {
    data.profiles.pop();
    data.activeProfileId = previousActiveId;
    return { ok: false, reason: 'storage' };
  }
  return { ok: true, profile };
}

function updateProfileData(profileId, { name, icon, color } = {}) {
  const profile = getProfileById(profileId);
  const sanitizedName = sanitizeProfileName(name);
  if (!profile) return { ok: false, reason: 'not-found' };
  if (!sanitizedName) return { ok: false, reason: 'name-required' };
  if (isProfileNameTaken(sanitizedName, profile.id)) return { ok: false, reason: 'duplicate-name' };

  const previous = {
    name: profile.name,
    icon: profile.icon,
    color: profile.color,
    updatedAt: profile.updatedAt,
  };
  profile.name = sanitizedName;
  profile.icon = sanitizeProfileIcon(icon);
  profile.color = sanitizeProfileColor(color);
  profile.updatedAt = new Date().toISOString();
  if (!persistData()) {
    Object.assign(profile, previous);
    return { ok: false, reason: 'storage' };
  }
  return { ok: true, profile };
}

function archiveProfileData(profileId) {
  const profile = getProfileById(profileId);
  if (!profile) return { ok: false, reason: 'not-found' };
  if (profile.archivedAt) return { ok: false, reason: 'already-archived' };
  const available = getAvailableProfiles();
  if (available.length <= 1) return { ok: false, reason: 'last-active' };

  const previousActiveId = data.activeProfileId;
  const previousArchivedAt = profile.archivedAt;
  const previousUpdatedAt = profile.updatedAt;
  profile.archivedAt = new Date().toISOString();
  profile.updatedAt = profile.archivedAt;
  if (data.activeProfileId === profile.id) {
    data.activeProfileId = available.find((item) => item.id !== profile.id).id;
  }
  if (!persistData()) {
    profile.archivedAt = previousArchivedAt;
    profile.updatedAt = previousUpdatedAt;
    data.activeProfileId = previousActiveId;
    return { ok: false, reason: 'storage' };
  }
  return { ok: true, profile };
}

function restoreProfileData(profileId) {
  const profile = getProfileById(profileId);
  if (!profile) return { ok: false, reason: 'not-found' };
  if (!profile.archivedAt) return { ok: false, reason: 'not-archived' };
  const previousArchivedAt = profile.archivedAt;
  const previousUpdatedAt = profile.updatedAt;
  profile.archivedAt = '';
  profile.updatedAt = new Date().toISOString();
  if (!persistData()) {
    profile.archivedAt = previousArchivedAt;
    profile.updatedAt = previousUpdatedAt;
    return { ok: false, reason: 'storage' };
  }
  return { ok: true, profile };
}

function deleteProfileData(profileId) {
  const profile = getProfileById(profileId);
  if (!profile) return { ok: false, reason: 'not-found' };
  if (data.profiles.length <= 1) return { ok: false, reason: 'last-profile' };
  const otherAvailable = getAvailableProfiles().filter((item) => item.id !== profile.id);
  if (data.activeProfileId === profile.id && !otherAvailable.length) {
    return { ok: false, reason: 'last-active' };
  }

  const previousProfiles = data.profiles;
  const previousActiveId = data.activeProfileId;
  data.profiles = data.profiles.filter((item) => item.id !== profile.id);
  if (data.activeProfileId === profile.id) data.activeProfileId = otherAvailable[0].id;
  if (!persistData()) {
    data.profiles = previousProfiles;
    data.activeProfileId = previousActiveId;
    return { ok: false, reason: 'storage' };
  }
  return { ok: true, profile };
}

function sanitizeInjectionOrder(order) {
  if (!Array.isArray(order)) return createDefaultInjectionOrder();
  const usedIds = new Set();
  const sanitized = [];
  order.slice(0, 100).forEach((item, index) => {
    if (!item || typeof item !== 'object') return;
    const side = ALLOWED_SIDES.has(item.side) ? item.side : '';
    const site = ALLOWED_SITES.has(item.site) ? item.site : '';
    if (!side || !site) return;
    let id = sanitizeProfileId(item.id) || `rotation-${index + 1}`;
    if (usedIds.has(id)) {
      const baseId = id;
      let suffix = 2;
      while (usedIds.has(`${baseId}-${suffix}`)) suffix += 1;
      id = `${baseId}-${suffix}`;
    }
    usedIds.add(id);
    sanitized.push({ id, side, site, enabled: item.enabled !== false });
  });
  if (!sanitized.length) return createDefaultInjectionOrder();
  return sanitized;
}

function sanitizeAppSettings(settings = {}) {
  const source =
    settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
  return {
    security: sanitizeSecuritySettings(source.security),
    appearance: sanitizeAppearanceSettings(source.appearance),
  };
}

function sanitizeAppMeta(meta = {}) {
  return {
    onboardingCompleted: Boolean(meta.onboardingCompleted),
    setupCompleted: Boolean(meta.setupCompleted),
  };
}

function sanitizeProfileMeta(meta = {}) {
  return { lastReminderDate: isValidIsoDate(meta.lastReminderDate) ? meta.lastReminderDate : '' };
}

function sanitizeSettings(settings = {}) {
  const dose = normalizeDose(settings.defaultDose) || DEFAULT_PROFILE_SETTINGS.defaultDose;
  const ampouleVolumeMl =
    normalizePositiveDecimal(settings.ampouleVolumeMl) ||
    DEFAULT_PROFILE_SETTINGS.ampouleVolumeMl;
  const ampouleDoseMl = normalizeOptionalPositiveDecimal(settings.ampouleDoseMl);
  const inferredDoseCount =
    decimalToNumber(ampouleVolumeMl) && decimalToNumber(ampouleDoseMl)
      ? Math.max(1, Math.floor(decimalToNumber(ampouleVolumeMl) / decimalToNumber(ampouleDoseMl) + 0.000001))
      : DEFAULT_PROFILE_SETTINGS.ampouleDoseCount;
  return {
    defaultDose: dose,
    unit: ALLOWED_UNITS.has(settings.unit) ? settings.unit : DEFAULT_PROFILE_SETTINGS.unit,
    defaultTime: isValidTime(settings.defaultTime)
      ? settings.defaultTime
      : DEFAULT_PROFILE_SETTINGS.defaultTime,
    voiceFeedback:
      typeof settings.voiceFeedback === 'boolean'
        ? settings.voiceFeedback
        : DEFAULT_PROFILE_SETTINGS.voiceFeedback,
    voiceConfirm:
      typeof settings.voiceConfirm === 'boolean'
        ? settings.voiceConfirm
        : DEFAULT_PROFILE_SETTINGS.voiceConfirm,
    reminderEnabled:
      typeof settings.reminderEnabled === 'boolean'
        ? settings.reminderEnabled
        : DEFAULT_PROFILE_SETTINGS.reminderEnabled,
    reminderTime: isValidTime(settings.reminderTime)
      ? settings.reminderTime
      : DEFAULT_PROFILE_SETTINGS.reminderTime,
    ampouleStartDate: isValidIsoDate(settings.ampouleStartDate)
      ? settings.ampouleStartDate
      : DEFAULT_PROFILE_SETTINGS.ampouleStartDate,
    ampouleStartNumber: normalizeAmpouleNumber(settings.ampouleStartNumber),
    ampouleVolumeMl,
    ampouleDoseMl,
    ampouleDoseCount: normalizeAmpouleDoseCount(settings.ampouleDoseCount, inferredDoseCount),
    ampouleMaxOpenDays: normalizeOptionalDayLimit(settings.ampouleMaxOpenDays),
  };
}

function sanitizeMeta(meta = {}) {
  return {
    onboardingCompleted: Boolean(meta.onboardingCompleted),
    setupCompleted: Boolean(meta.setupCompleted),
    lastReminderDate: isValidIsoDate(meta.lastReminderDate) ? meta.lastReminderDate : '',
  };
}

function sanitizeAmpoule(ampoule) {
  if (!ampoule || typeof ampoule !== 'object') return null;
  const id =
    typeof ampoule.id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(ampoule.id) ? ampoule.id : '';
  const startDate = isValidIsoDate(ampoule.startDate) ? ampoule.startDate : '';
  const volumeMl = normalizePositiveDecimal(ampoule.volumeMl);
  const doseMl = normalizePositiveDecimal(ampoule.doseMl);
  if (!id || !startDate || !volumeMl || !doseMl) return null;
  return {
    id,
    number: normalizeAmpouleNumber(ampoule.number),
    startDate,
    volumeMl,
    doseMl,
    targetDoseCount: normalizeAmpouleDoseCount(
      ampoule.targetDoseCount,
      Math.max(1, Math.floor(decimalToNumber(volumeMl) / decimalToNumber(doseMl) + 0.000001))
    ),
    status: ALLOWED_AMPOULE_STATUSES.has(ampoule.status) ? ampoule.status : 'paused',
    createdAt: isValidDateTime(ampoule.createdAt)
      ? ampoule.createdAt
      : new Date(`${startDate}T00:00:00`).toISOString(),
    updatedAt: isValidDateTime(ampoule.updatedAt) ? ampoule.updatedAt : '',
  };
}

function normalizeAmpouleCollection(ampoules, entries, requestedActiveId = '') {
  const byId = new Map(ampoules.map((ampoule) => [ampoule.id, ampoule]));
  const normalizedEntries = entries.map((entry) => {
    const ampouleId = entry.ampouleId && byId.has(entry.ampouleId) ? entry.ampouleId : '';
    const ampoule = ampouleId ? byId.get(ampouleId) : null;
    const historicalDoseMl =
      entry.status === 'given' && ampoule
        ? normalizePositiveDecimal(entry.ampouleDoseMl) ||
          (entry.unit === 'ml'
            ? normalizePositiveDecimal(entry.dose)
            : normalizePositiveDecimal(ampoule.doseMl))
        : '';
    return { ...entry, ampouleId, ampouleDoseMl: historicalDoseMl };
  });
  const remainingById = new Map(
    ampoules.map((ampoule) => {
      const fallbackDoseMl = decimalToNumber(ampoule.doseMl);
      const used = normalizedEntries
        .filter((entry) => entry.ampouleId === ampoule.id && entry.status === 'given')
        .reduce((sum, entry) => sum + getEntryAmpouleDoseMl(entry, fallbackDoseMl), 0);
      return [ampoule.id, Math.max(0, decimalToNumber(ampoule.volumeMl) - used)];
    })
  );
  let activeAmpouleId =
    typeof requestedActiveId === 'string' &&
    byId.has(requestedActiveId) &&
    (remainingById.get(requestedActiveId) || 0) > 0.000001
      ? requestedActiveId
      : '';
  if (!activeAmpouleId) {
    activeAmpouleId =
      ampoules.find(
        (ampoule) => ampoule.status === 'active' && (remainingById.get(ampoule.id) || 0) > 0.000001
      )?.id || '';
  }
  const normalizedAmpoules = ampoules.map((ampoule) => {
    const remaining = remainingById.get(ampoule.id) || 0;
    return {
      ...ampoule,
      status:
        remaining <= 0.000001 ? 'finished' : ampoule.id === activeAmpouleId ? 'active' : 'paused',
    };
  });
  return { ampoules: normalizedAmpoules, activeAmpouleId, entries: normalizedEntries };
}

function migrateLegacyAmpoules(entries, settings) {
  const startDate = settings.ampouleStartDate || '';
  const volumeMl = decimalToNumber(settings.ampouleVolumeMl);
  const doseMl =
    settings.unit === 'ml'
      ? decimalToNumber(settings.defaultDose)
      : decimalToNumber(settings.ampouleDoseMl);
  if (!startDate || !volumeMl || !doseMl) return { ampoules: [], activeAmpouleId: '', entries };

  const ampoules = [];
  const migratedEntries = entries.map((entry) => ({ ...entry, ampouleId: entry.ampouleId || '' }));
  let number = normalizeAmpouleNumber(settings.ampouleStartNumber);
  let current = createAmpouleRecord({ number, startDate, volumeMl, doseMl, status: 'active' });
  ampoules.push(current);
  let remainingMl = volumeMl;

  migratedEntries
    .filter((entry) => entry.date >= startDate)
    .sort((a, b) => ampouleSortKey(a).localeCompare(ampouleSortKey(b)))
    .forEach((entry) => {
      if (entry.status === 'given' && remainingMl <= 0.000001) {
        current.status = 'finished';
        number += 1;
        current = createAmpouleRecord({
          number,
          startDate: entry.date,
          volumeMl,
          doseMl,
          status: 'active',
        });
        ampoules.push(current);
        remainingMl = volumeMl;
      }
      entry.ampouleId = current.id;
      if (entry.status === 'given') {
        entry.ampouleDoseMl =
          normalizePositiveDecimal(entry.ampouleDoseMl) ||
          (entry.unit === 'ml'
            ? normalizePositiveDecimal(entry.dose)
            : normalizePositiveDecimal(doseMl));
        remainingMl = Math.max(0, remainingMl - getEntryAmpouleDoseMl(entry, doseMl));
      }
    });

  if (remainingMl <= 0.000001) current.status = 'finished';
  const activeAmpouleId = current.status === 'active' ? current.id : '';
  return { ampoules, activeAmpouleId, entries: migratedEntries };
}

function sanitizeEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const id =
    typeof entry.id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(entry.id) ? entry.id : '';
  const date = isValidIsoDate(entry.date) ? entry.date : '';
  const time = isValidTime(entry.time) ? entry.time : '';
  const status = ALLOWED_STATUSES.has(entry.status) ? entry.status : '';
  if (!id || !date || !time || !status) return null;

  const base = {
    id,
    date,
    time,
    status,
    note: typeof entry.note === 'string' ? entry.note.trim().slice(0, MAX_NOTE_LENGTH) : '',
    correctedAt: isValidDateTime(entry.correctedAt) ? entry.correctedAt : '',
    createdAt: isValidDateTime(entry.createdAt)
      ? entry.createdAt
      : new Date(`${date}T${time}:00`).toISOString(),
    updatedAt: isValidDateTime(entry.updatedAt) ? entry.updatedAt : '',
    ampouleId:
      typeof entry.ampouleId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(entry.ampouleId)
        ? entry.ampouleId
        : '',
    ampouleDoseMl: normalizeOptionalPositiveDecimal(entry.ampouleDoseMl),
  };

  if (status === 'skipped') {
    return { ...base, dose: '', unit: '', side: '', site: '', ampouleDoseMl: '' };
  }

  const dose = normalizeDose(entry.dose);
  const unit = ALLOWED_UNITS.has(entry.unit) ? entry.unit : '';
  const side = ALLOWED_SIDES.has(entry.side) ? entry.side : '';
  const site = ALLOWED_SITES.has(entry.site) ? entry.site : '';
  if (!dose || !unit || !side || !site) return null;
  return { ...base, dose, unit, side, site };
}

function keepOneEntryPerDate(entries) {
  const sorted = [...entries].sort((a, b) =>
    entryFreshnessKey(b).localeCompare(entryFreshnessKey(a))
  );
  const seenDates = new Set();
  const unique = [];
  let removedDuplicates = 0;
  sorted.forEach((entry) => {
    if (seenDates.has(entry.date)) {
      removedDuplicates += 1;
      return;
    }
    seenDates.add(entry.date);
    unique.push(entry);
  });
  return { entries: unique, removedDuplicates };
}

function entryFreshnessKey(entry) {
  return entry.updatedAt || entry.createdAt || `${entry.date}T${entry.time}:00`;
}

function persistData({ notifyError = true } = {}) {
  try {
    const previous = secureStorageGet(STORAGE_KEY);
    if (previous && !secureStorageSet(BACKUP_STORAGE_KEY, previous)) {
      throw new Error('Nie udało się zapisać szyfrowanej kopii poprzednich danych.');
    }
    if (!secureStorageSet(STORAGE_KEY, JSON.stringify(data))) {
      throw new Error('Nie udało się zapisać zaszyfrowanych danych.');
    }
    window.queueMicrotask(() => {
      scheduleDailyReminder();
      syncReminderStateWithServiceWorker();
    });
    return true;
  } catch (error) {
    console.error('Nie udało się zapisać danych:', error);
    if (notifyError && el['toast-region'])
      showToast(
        'Nie udało się zapisać danych w pamięci urządzenia. Wykonaj eksport kopii JSON.',
        'error'
      );
    else startupWarnings.push('Nie udało się zapisać danych w pamięci urządzenia.');
    return false;
  }
}

function safeStorageGet(key) {
  return secureStorageGet(key);
}

function safeStorageSet(key, value) {
  return secureStorageSet(key, value);
}

function structuredCloneSafe(value) {
  return typeof structuredClone === 'function'
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));
}

function isValidIsoDate(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return Boolean(match && isValidDateParts(Number(match[1]), Number(match[2]), Number(match[3])));
}

function isValidTime(value) {
  const match = String(value || '').match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  return Boolean(match);
}

function isValidDateTime(value) {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

function createDefaultDraft(overrides = {}) {
  const now = new Date();
  return {
    id: '',
    date: localDateISO(now),
    time: localTime(now),
    dose: data.settings.defaultDose,
    unit: data.settings.unit,
    side: '',
    site: '',
    status: 'given',
    note: '',
    ...overrides,
  };
}

function createInitialQuickDraft() {
  const todayEntry = getEntryForDate(localDateISO());
  if (todayEntry) return { ...todayEntry };
  const suggestion = getSuggestedPlace(new Date());
  return createDefaultDraft({
    time: data.settings.defaultTime,
    side: suggestion.side || '',
    site: suggestion.site || '',
  });
}

function resetQuickDraftForToday() {
  quickDraft = createInitialQuickDraft();
  quickDraftTouched = false;
  lastRecognizedText = '';
}

function getEntryForDate(date, excludeId = '') {
  return data.entries.find((entry) => entry.date === date && entry.id !== excludeId) || null;
}

function flushStartupWarnings() {
  if (!startupWarnings.length) return;
  const message = startupWarnings.join(' ');
  startupWarnings.length = 0;
  showToast(message, 'error', 9000);
}

function handleAppResume() {
  if (appLocked) return;
  if (applyProfileFromLaunchUrl()) {
    resetQuickDraftForToday();
    renderAll();
  }
  refreshDayState();
  checkReminderDue();
}

function refreshDayState() {
  updateCurrentDateHeader();
  const currentDate = localDateISO();
  if (currentDate === lastKnownLocalDate) return;

  const previousDate = lastKnownLocalDate;
  lastKnownLocalDate = currentDate;
  if (!quickDraftTouched && (!quickDraft.id || quickDraft.date === previousDate)) {
    resetQuickDraftForToday();
  } else if (quickDraft.date === previousDate) {
    showToast(
      'Zmienił się dzień. Sprawdź datę przygotowanego wpisu przed zapisaniem.',
      'error',
      7000
    );
  }
  if (activeView === 'today') {
    selectedCalendarDate = currentDate;
    calendarCursor = startOfMonth(new Date());
  }
  renderAll();
  scheduleDailyReminder();
  syncReminderStateWithServiceWorker();
  scheduleMidnightRefresh();
}

function scheduleMidnightRefresh() {
  if (midnightTimer) window.clearTimeout(midnightTimer);
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1, 0);
  midnightTimer = window.setTimeout(
    () => refreshDayState(),
    Math.max(1000, next.getTime() - now.getTime())
  );
}
const SECURE_DB_NAME = 'dzienniczek-secure-storage-v1';
const SECURE_DB_VERSION = 1;
const SECURE_RECORD_STORE = 'records';
const SECURE_KEY_STORE = 'keys';
const SECURE_KEY_ID = 'medical-data-key-v1';
const SECURE_RECORD_AAD_PREFIX = 'DzienniczekHormonu|';
const SECURE_RECORD_AAD_SUFFIX = '|v1';
const ENCRYPTED_BACKUP_AAD = 'Dzienniczek Hormonu|encrypted-backup|v1';
const ENCRYPTED_BACKUP_FORMAT_VERSION = 1;
const PBKDF2_ITERATIONS = 210000;
const BACKUP_PASSWORD_MIN_LENGTH = 8;
const SECURE_STORAGE_SLOTS = Object.freeze([
  STORAGE_KEY,
  BACKUP_STORAGE_KEY,
  AUTO_IMPORT_BACKUP_KEY,
]);

let secureStorageAdapter = null;
let secureStorageReady = false;
let secureStorageFailed = false;
let secureStorageTypeLabel = 'nieuruchomiony';
let secureWriteQueue = Promise.resolve();
let secureBroadcastChannel = null;
const secureStorageCache = new Map();
let securityEventsBound = false;
let appLocked = false;
let appBackgroundedAt = 0;
let failedUnlockAttempts = 0;
let unlockBlockedUntil = 0;

function defaultSecuritySettings() {
  return {
    pinEnabled: false,
    pinSalt: '',
    pinHash: '',
    biometricEnabled: false,
    autoLockMinutes: 5,
  };
}

function sanitizeSecuritySettings(settings = {}) {
  const pinSalt = isValidBase64(settings.pinSalt, 16) ? settings.pinSalt : '';
  const pinHash = isValidBase64(settings.pinHash, 32) ? settings.pinHash : '';
  const pinEnabled = Boolean(settings.pinEnabled && pinSalt && pinHash);
  const allowedTimeouts = new Set([0, 1, 5, 15, 30]);
  const requestedTimeout = Number(settings.autoLockMinutes);
  return {
    pinEnabled,
    pinSalt: pinEnabled ? pinSalt : '',
    pinHash: pinEnabled ? pinHash : '',
    biometricEnabled: Boolean(pinEnabled && settings.biometricEnabled),
    autoLockMinutes: allowedTimeouts.has(requestedTimeout) ? requestedTimeout : 5,
  };
}

function getSecuritySettings(container = data) {
  if (!container.appSettings || typeof container.appSettings !== 'object') {
    container.appSettings = {};
  }
  container.appSettings.security = sanitizeSecuritySettings(container.appSettings.security);
  return container.appSettings.security;
}

async function initializeSecureStorage() {
  if (secureStorageReady) return;
  if (!globalThis.crypto?.subtle && !hasNativeSecureStorage()) {
    throw new Error('Ta przeglądarka nie udostępnia bezpiecznej kryptografii Web Crypto.');
  }

  secureStorageAdapter = hasNativeSecureStorage()
    ? createNativeSecureStorageAdapter()
    : await createBrowserSecureStorageAdapter();
  secureStorageTypeLabel = secureStorageAdapter.label;

  const readFailures = [];
  for (const slot of SECURE_STORAGE_SLOTS) {
    let encryptedValue;
    try {
      encryptedValue = await secureStorageAdapter.read(slot);
    } catch (error) {
      readFailures.push({ slot, error });
      continue;
    }
    const legacyValue = readLegacyMedicalStorage(slot);
    if (encryptedValue === null && legacyValue !== null) {
      await secureStorageAdapter.write(slot, legacyValue);
      encryptedValue = legacyValue;
    }
    if (encryptedValue !== null) secureStorageCache.set(slot, encryptedValue);
    else secureStorageCache.delete(slot);

    if (legacyValue !== null && encryptedValue !== null) removeLegacyMedicalStorage(slot);
  }

  if (readFailures.length) {
    const primaryAvailable = secureStorageCache.has(STORAGE_KEY);
    const backupAvailable = secureStorageCache.has(BACKUP_STORAGE_KEY);
    const unrecoverable = readFailures.some(({ slot }) => {
      if (slot === STORAGE_KEY) return !backupAvailable;
      if (slot === BACKUP_STORAGE_KEY) return !primaryAvailable;
      return false;
    });
    if (unrecoverable) throw readFailures[0].error;
    startupWarnings.push(
      'Jeden z zaszyfrowanych zapisów był uszkodzony. Aplikacja użyła prawidłowej kopii.'
    );
  }

  secureStorageReady = true;
  configureSecureStorageBroadcast();
}

function hasNativeSecureStorage() {
  try {
    return (
      window.NativeBridge?.secureStorageType?.() === 'android-keystore-aes-gcm' &&
      typeof window.NativeBridge?.secureStorageRead === 'function'
    );
  } catch {
    return false;
  }
}

function createNativeSecureStorageAdapter() {
  return {
    label: 'Android Keystore · AES-256-GCM',
    synchronous: true,
    async read(slot) {
      const result = window.NativeBridge.secureStorageRead(slot);
      if (!result?.ok) throw new Error('Android Keystore nie może odczytać danych.');
      return result.exists ? String(result.value ?? '') : null;
    },
    async write(slot, value) {
      if (!window.NativeBridge.secureStorageWrite(slot, value)) {
        throw new Error('Android Keystore nie może zapisać danych.');
      }
    },
    async remove(slot) {
      if (!window.NativeBridge.secureStorageRemove(slot)) {
        throw new Error('Android Keystore nie może usunąć danych.');
      }
    },
    writeSync(slot, value) {
      return window.NativeBridge.secureStorageWrite(slot, value);
    },
    removeSync(slot) {
      return window.NativeBridge.secureStorageRemove(slot);
    },
  };
}

async function createBrowserSecureStorageAdapter() {
  if (!('indexedDB' in window)) throw new Error('Brak bezpiecznego magazynu IndexedDB.');
  const database = await openSecureDatabase();
  const key = await getOrCreateBrowserStorageKey(database);
  return {
    label: 'IndexedDB · AES-256-GCM',
    synchronous: false,
    async read(slot) {
      const record = await idbGet(database, SECURE_RECORD_STORE, slot);
      if (!record) return null;
      if (
        record.version !== 1 ||
        record.algorithm !== 'AES-GCM' ||
        typeof record.iv !== 'string' ||
        typeof record.ciphertext !== 'string'
      ) {
        throw new Error('Nieprawidłowy format zaszyfrowanego magazynu.');
      }
      const iv = base64ToBytes(record.iv);
      const ciphertext = base64ToBytes(record.ciphertext);
      if (iv.length !== 12 || ciphertext.length < 16) {
        throw new Error('Uszkodzony zaszyfrowany zapis.');
      }
      const plaintext = await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv,
          additionalData: utf8Bytes(secureRecordAad(slot)),
          tagLength: 128,
        },
        key,
        ciphertext
      );
      return new TextDecoder().decode(plaintext);
    },
    async write(slot, value) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt(
        {
          name: 'AES-GCM',
          iv,
          additionalData: utf8Bytes(secureRecordAad(slot)),
          tagLength: 128,
        },
        key,
        utf8Bytes(value)
      );
      await idbPut(database, SECURE_RECORD_STORE, {
        slot,
        version: 1,
        algorithm: 'AES-GCM',
        iv: bytesToBase64(iv),
        ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
        updatedAt: new Date().toISOString(),
      });
    },
    async remove(slot) {
      await idbDelete(database, SECURE_RECORD_STORE, slot);
    },
  };
}

function openSecureDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(SECURE_DB_NAME, SECURE_DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(SECURE_RECORD_STORE)) {
        database.createObjectStore(SECURE_RECORD_STORE, { keyPath: 'slot' });
      }
      if (!database.objectStoreNames.contains(SECURE_KEY_STORE)) {
        database.createObjectStore(SECURE_KEY_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Nie można otworzyć IndexedDB.'));
    request.onblocked = () =>
      reject(new Error('Aktualizacja bezpiecznego magazynu jest zablokowana.'));
  });
}

async function getOrCreateBrowserStorageKey(database) {
  const stored = await idbGet(database, SECURE_KEY_STORE, SECURE_KEY_ID);
  if (stored?.key) return stored.key;
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  try {
    await idbAdd(database, SECURE_KEY_STORE, { id: SECURE_KEY_ID, key });
    return key;
  } catch (error) {
    if (error?.name !== 'ConstraintError') throw error;
    const concurrent = await idbGet(database, SECURE_KEY_STORE, SECURE_KEY_ID);
    if (concurrent?.key) return concurrent.key;
    throw new Error('Nie udało się ustalić klucza szyfrowania.', { cause: error });
  }
}

function idbGet(database, storeName, key) {
  return new Promise((resolve, reject) => {
    const request = database.transaction(storeName, 'readonly').objectStore(storeName).get(key);
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error || new Error('Błąd odczytu IndexedDB.'));
  });
}

function idbPut(database, storeName, value) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readwrite');
    transaction.objectStore(storeName).put(value);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('Błąd zapisu IndexedDB.'));
    transaction.onabort = () =>
      reject(transaction.error || new Error('Zapis IndexedDB przerwany.'));
  });
}

function idbAdd(database, storeName, value) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readwrite');
    const request = transaction.objectStore(storeName).add(value);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(request.error || transaction.error || new Error('Błąd tworzenia klucza IndexedDB.'));
    transaction.onabort = () =>
      reject(request.error || transaction.error || new Error('Tworzenie klucza przerwane.'));
  });
}

function idbDelete(database, storeName, key) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readwrite');
    transaction.objectStore(storeName).delete(key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error || new Error('Błąd usuwania z IndexedDB.'));
    transaction.onabort = () =>
      reject(transaction.error || new Error('Usuwanie z IndexedDB przerwane.'));
  });
}

function secureRecordAad(slot) {
  return `${SECURE_RECORD_AAD_PREFIX}${slot}${SECURE_RECORD_AAD_SUFFIX}`;
}

function readLegacyMedicalStorage(slot) {
  try {
    return localStorage.getItem(slot);
  } catch {
    return null;
  }
}

function removeLegacyMedicalStorage(slot) {
  try {
    localStorage.removeItem(slot);
  } catch (error) {
    console.warn('Nie udało się usunąć starego jawnego zapisu:', error);
  }
}

function secureStorageGet(slot) {
  if (!SECURE_STORAGE_SLOTS.includes(slot)) return null;
  return secureStorageCache.has(slot) ? secureStorageCache.get(slot) : null;
}

function secureStorageSet(slot, value) {
  if (!secureStorageReady || secureStorageFailed || !SECURE_STORAGE_SLOTS.includes(slot)) {
    return false;
  }
  const normalizedValue = String(value ?? '');
  if (secureStorageAdapter.synchronous) {
    const saved = secureStorageAdapter.writeSync(slot, normalizedValue);
    if (saved) secureStorageCache.set(slot, normalizedValue);
    else handleSecureStorageFailure(new Error('Android Keystore odrzucił zapis.'));
    return saved;
  }

  secureStorageCache.set(slot, normalizedValue);
  secureWriteQueue = secureWriteQueue
    .then(() => secureStorageAdapter.write(slot, normalizedValue))
    .then(() => secureBroadcastChannel?.postMessage({ type: 'changed', slot }))
    .catch(handleSecureStorageFailure);
  return true;
}

function secureStorageRemove(slot) {
  if (!secureStorageReady || secureStorageFailed || !SECURE_STORAGE_SLOTS.includes(slot)) {
    return false;
  }
  if (secureStorageAdapter.synchronous) {
    const removed = secureStorageAdapter.removeSync(slot);
    if (removed) secureStorageCache.delete(slot);
    else handleSecureStorageFailure(new Error('Android Keystore odrzucił usunięcie.'));
    return removed;
  }

  secureStorageCache.delete(slot);
  secureWriteQueue = secureWriteQueue
    .then(() => secureStorageAdapter.remove(slot))
    .then(() => secureBroadcastChannel?.postMessage({ type: 'changed', slot }))
    .catch(handleSecureStorageFailure);
  return true;
}

async function flushSecureStorageWrites() {
  await secureWriteQueue;
  if (secureStorageFailed) throw new Error('Bezpieczny magazyn danych zgłosił błąd zapisu.');
}

function configureSecureStorageBroadcast() {
  if (secureStorageAdapter.synchronous || typeof BroadcastChannel !== 'function') return;
  secureBroadcastChannel = new BroadcastChannel('dzienniczek-secure-data-v1');
  secureBroadcastChannel.addEventListener('message', async (event) => {
    if (event.data?.type !== 'changed' || !SECURE_STORAGE_SLOTS.includes(event.data.slot)) return;
    try {
      const value = await secureStorageAdapter.read(event.data.slot);
      if (value === null) secureStorageCache.delete(event.data.slot);
      else secureStorageCache.set(event.data.slot, value);
      if (event.data.slot === STORAGE_KEY && !appLocked) {
        data = attachActiveProfileAliases(loadData());
        resetRuntimeStateAfterSecureLoad();
        renderAll();
        renderSecuritySettings();
        showToast('Dane odświeżono z innej karty.', 'success');
      }
    } catch (error) {
      handleSecureStorageFailure(error);
    }
  });
}

function handleSecureStorageFailure(error) {
  secureStorageFailed = true;
  console.error('Błąd bezpiecznego magazynu:', error);
  if (el['toast-region']) {
    showToast(
      'Bezpieczny zapis danych nie działa. Nie zamykaj aplikacji i wyeksportuj zaszyfrowaną kopię.',
      'error',
      12000
    );
  } else {
    startupWarnings.push('Bezpieczny zapis danych nie działa.');
  }
}

/* eslint-disable no-func-assign */

const ANDROID_STORAGE_FALLBACK_MARKER = 'dzienniczek-android-storage-fallback-v1';
let androidStorageFallbackPromise = null;
let lastSecureStorageErrorToastAt = 0;

function androidStorageFallbackRequested() {
  try {
    return localStorage.getItem(ANDROID_STORAGE_FALLBACK_MARKER) === '1';
  } catch {
    return false;
  }
}

function setAndroidStorageFallbackRequested(enabled) {
  try {
    if (enabled) localStorage.setItem(ANDROID_STORAGE_FALLBACK_MARKER, '1');
    else localStorage.removeItem(ANDROID_STORAGE_FALLBACK_MARKER);
  } catch {
    // WebView może chwilowo odrzucić localStorage. Sam IndexedDB nadal może działać.
  }
}

const originalHasNativeSecureStorage = hasNativeSecureStorage;
hasNativeSecureStorage = function hasRecoverableNativeSecureStorage() {
  if (androidStorageFallbackRequested()) return false;
  return originalHasNativeSecureStorage();
};

function activateAndroidStorageFallback() {
  setAndroidStorageFallbackRequested(true);
  if (!androidStorageFallbackPromise) {
    androidStorageFallbackPromise = createBrowserSecureStorageAdapter()
      .then((adapter) => {
        secureStorageAdapter = adapter;
        secureStorageTypeLabel = `${adapter.label} · tryb zapasowy APK`;
        secureStorageFailed = false;
        return adapter;
      })
      .catch((error) => {
        androidStorageFallbackPromise = null;
        setAndroidStorageFallbackRequested(false);
        throw error;
      });
  }
  return androidStorageFallbackPromise;
}

function queueAndroidFallbackWrite(slot, normalizedValue) {
  secureStorageCache.set(slot, normalizedValue);
  secureWriteQueue = secureWriteQueue
    .then(() => activateAndroidStorageFallback())
    .then((adapter) => adapter.write(slot, normalizedValue))
    .then(() => {
      secureStorageFailed = false;
      secureBroadcastChannel?.postMessage({ type: 'changed', slot });
    })
    .catch(handleSecureStorageFailure);
  return true;
}

function queueAndroidFallbackRemove(slot) {
  secureStorageCache.delete(slot);
  secureWriteQueue = secureWriteQueue
    .then(() => activateAndroidStorageFallback())
    .then((adapter) => adapter.remove(slot))
    .then(() => {
      secureStorageFailed = false;
      secureBroadcastChannel?.postMessage({ type: 'changed', slot });
    })
    .catch(handleSecureStorageFailure);
  return true;
}

secureStorageSet = function recoverableSecureStorageSet(slot, value) {
  if (!secureStorageReady || !SECURE_STORAGE_SLOTS.includes(slot)) return false;
  const normalizedValue = String(value ?? '');

  if (secureStorageAdapter.synchronous) {
    let saved = false;
    try {
      saved = secureStorageAdapter.writeSync(slot, normalizedValue);
    } catch (error) {
      console.warn('Natywny magazyn Android odrzucił zapis. Włączam tryb zapasowy.', error);
    }
    if (saved) {
      secureStorageCache.set(slot, normalizedValue);
      secureStorageFailed = false;
      return true;
    }
    return queueAndroidFallbackWrite(slot, normalizedValue);
  }

  secureStorageCache.set(slot, normalizedValue);
  secureWriteQueue = secureWriteQueue
    .then(() => secureStorageAdapter.write(slot, normalizedValue))
    .then(() => {
      secureStorageFailed = false;
      secureBroadcastChannel?.postMessage({ type: 'changed', slot });
    })
    .catch(handleSecureStorageFailure);
  return true;
};

secureStorageRemove = function recoverableSecureStorageRemove(slot) {
  if (!secureStorageReady || !SECURE_STORAGE_SLOTS.includes(slot)) return false;

  if (secureStorageAdapter.synchronous) {
    let removed = false;
    try {
      removed = secureStorageAdapter.removeSync(slot);
    } catch (error) {
      console.warn('Natywny magazyn Android odrzucił usunięcie. Włączam tryb zapasowy.', error);
    }
    if (removed) {
      secureStorageCache.delete(slot);
      secureStorageFailed = false;
      return true;
    }
    return queueAndroidFallbackRemove(slot);
  }

  secureStorageCache.delete(slot);
  secureWriteQueue = secureWriteQueue
    .then(() => secureStorageAdapter.remove(slot))
    .then(() => {
      secureStorageFailed = false;
      secureBroadcastChannel?.postMessage({ type: 'changed', slot });
    })
    .catch(handleSecureStorageFailure);
  return true;
};

flushSecureStorageWrites = async function flushRecoverableSecureStorageWrites() {
  await secureWriteQueue;
  if (secureStorageFailed) throw new Error('Bezpieczny magazyn danych zgłosił błąd zapisu.');
};

handleSecureStorageFailure = function handleRecoverableSecureStorageFailure(error) {
  secureStorageFailed = true;
  console.error('Błąd bezpiecznego magazynu:', error);
  const now = Date.now();
  if (now - lastSecureStorageErrorToastAt < 5000) return;
  lastSecureStorageErrorToastAt = now;
  if (el['toast-region']) {
    showToast(
      'Nie udało się zapisać danych także w zapasowym magazynie. Nie zamykaj aplikacji i wyeksportuj kopię.',
      'error',
      12000
    );
  } else {
    startupWarnings.push('Bezpieczny zapis danych nie działa.');
  }
};

saveAutomaticImportBackup = function saveNonBlockingAutomaticImportBackup(
  reason = 'przed importem'
) {
  try {
    const payload = createBackupPayload('all', data.activeProfileId, {
      automatic: true,
      reason,
      savedAt: new Date().toISOString(),
    });
    if (!secureStorageSet(AUTO_IMPORT_BACKUP_KEY, JSON.stringify(payload))) {
      throw new Error('Bezpieczny magazyn odrzucił automatyczną kopię.');
    }
    renderAutomaticBackupState();
    return true;
  } catch (error) {
    console.warn('Nie udało się utworzyć dodatkowej kopii przed importem:', error);
    showToast(
      'Nie utworzono dodatkowej kopii przed importem. Import będzie kontynuowany.',
      '',
      6500
    );
    return true;
  }
};

function resetRuntimeStateAfterSecureLoad() {
  todayDashboardMode = getAvailableProfiles().length > 1 ? 'all' : 'profile';
  calendarProfileScope = data.activeProfileId;
  historyProfileScope = data.activeProfileId;
  reportProfileScope = data.activeProfileId;
  quickDraft = createInitialQuickDraft();
  quickDraftTouched = false;
}

function bindSecurityEvents() {
  if (securityEventsBound) return;
  securityEventsBound = true;
  el['security-pin-form']?.addEventListener('submit', saveSecurityPin);
  el['security-remove-pin-button']?.addEventListener('click', removeSecurityPin);
  el['security-biometric-button']?.addEventListener('click', toggleBiometricUnlock);
  el['security-auto-lock']?.addEventListener('change', saveAutoLockSetting);
  el['security-lock-now-button']?.addEventListener('click', () => lockApplication('manual'));
  el['security-unlock-form']?.addEventListener('submit', unlockWithPin);
  el['security-unlock-biometric']?.addEventListener('click', unlockWithBiometrics);

  const background = () => handleSecurityBackground();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') background();
    else handleSecurityForeground();
  });
  window.addEventListener('pagehide', background);
  window.addEventListener('nativeAppBackgrounded', background);
  window.addEventListener('nativeAppResume', handleSecurityForeground);
  window.addEventListener('focus', handleSecurityForeground);
}

function renderSecuritySettings() {
  const settings = getSecuritySettings();
  if (el['security-storage-status']) {
    el['security-storage-status'].textContent = secureStorageFailed
      ? 'Błąd bezpiecznego magazynu'
      : secureStorageTypeLabel;
  }
  if (el['security-pin-status']) {
    el['security-pin-status'].textContent = settings.pinEnabled
      ? 'PIN jest włączony'
      : 'PIN jest wyłączony';
  }
  if (el['security-current-pin-wrap']) {
    el['security-current-pin-wrap'].hidden = !settings.pinEnabled;
  }
  if (el['security-pin-submit-button']) {
    el['security-pin-submit-button'].textContent = settings.pinEnabled ? 'Zmień PIN' : 'Włącz PIN';
  }
  if (el['security-remove-pin-button']) {
    el['security-remove-pin-button'].hidden = !settings.pinEnabled;
  }
  if (el['security-auto-lock']) {
    el['security-auto-lock'].value = String(settings.autoLockMinutes);
    el['security-auto-lock'].disabled = !settings.pinEnabled;
  }
  if (el['security-lock-now-button'])
    el['security-lock-now-button'].disabled = !settings.pinEnabled;

  const biometricState = window.NativeBridge?.biometricStatus?.() || 'unsupported';
  if (el['security-biometric-status']) {
    el['security-biometric-status'].textContent =
      biometricState === 'available'
        ? settings.biometricEnabled
          ? 'Biometria jest włączona'
          : 'Biometria jest dostępna'
        : 'Biometria jest dostępna w zgodnej aplikacji na Androidzie';
  }
  if (el['security-biometric-button']) {
    el['security-biometric-button'].hidden = biometricState !== 'available';
    el['security-biometric-button'].disabled = !settings.pinEnabled;
    el['security-biometric-button'].textContent = settings.biometricEnabled
      ? 'Wyłącz biometrię'
      : 'Włącz biometrię';
  }
  if (el['security-unlock-biometric']) {
    el['security-unlock-biometric'].hidden = !(
      settings.biometricEnabled && biometricState === 'available'
    );
  }
}

async function saveSecurityPin(event) {
  event.preventDefault();
  const settings = getSecuritySettings();
  const currentPin = String(el['security-current-pin']?.value || '');
  const newPin = String(el['security-new-pin']?.value || '');
  const confirmation = String(el['security-confirm-pin']?.value || '');
  try {
    if (settings.pinEnabled && !(await verifyPin(currentPin))) {
      throw new Error('Obecny PIN jest nieprawidłowy.');
    }
    validatePin(newPin);
    if (newPin !== confirmation) throw new Error('Nowy PIN i powtórzenie nie są takie same.');
    const salt = await randomBase64(16);
    const hash = await derivePinHash(newPin, salt);
    if (!salt || !hash) throw new Error('Nie udało się utworzyć zabezpieczenia PIN.');
    data.appSettings.security = {
      ...settings,
      pinEnabled: true,
      pinSalt: salt,
      pinHash: hash,
    };
    if (!persistData()) throw new Error('Nie udało się zapisać PIN-u.');
    clearSecurityPinFields();
    renderSecuritySettings();
    showToast('PIN aplikacji został zapisany.', 'success');
  } catch (error) {
    showToast(error.message || 'Nie udało się zapisać PIN-u.', 'error', 7000);
  }
}

async function removeSecurityPin() {
  const currentPin = String(el['security-current-pin']?.value || '');
  if (!(await verifyPin(currentPin))) {
    showToast('Wpisz prawidłowy obecny PIN, aby wyłączyć blokadę.', 'error');
    return;
  }
  if (!window.confirm('Wyłączyć PIN, biometrię i automatyczną blokadę aplikacji?')) return;
  data.appSettings.security = defaultSecuritySettings();
  if (!persistData()) return;
  clearSecurityPinFields();
  renderSecuritySettings();
  setApplicationLocked(false);
  showToast('Blokada aplikacji została wyłączona.', 'success');
}

async function toggleBiometricUnlock() {
  const settings = getSecuritySettings();
  if (!settings.pinEnabled) {
    showToast('Najpierw ustaw PIN awaryjny.', 'error');
    return;
  }
  if (settings.biometricEnabled) {
    settings.biometricEnabled = false;
    persistData();
    renderSecuritySettings();
    showToast('Odblokowanie biometrią zostało wyłączone.', 'success');
    return;
  }
  const result = await window.NativeBridge?.requestBiometricUnlock?.();
  if (!result?.success) {
    showToast('Nie potwierdzono biometrii.', 'error');
    return;
  }
  settings.biometricEnabled = true;
  persistData();
  renderSecuritySettings();
  showToast('Odblokowanie biometrią zostało włączone.', 'success');
}

function saveAutoLockSetting() {
  const settings = getSecuritySettings();
  settings.autoLockMinutes = sanitizeSecuritySettings({
    ...settings,
    autoLockMinutes: Number(el['security-auto-lock']?.value),
  }).autoLockMinutes;
  if (persistData()) showToast('Czas automatycznej blokady został zapisany.', 'success');
  renderSecuritySettings();
}

function enforceInitialSecurityLock() {
  const settings = getSecuritySettings();
  setApplicationLocked(settings.pinEnabled);
  document.documentElement.classList.remove('security-pending');
  renderSecuritySettings();
}

function handleSecurityBackground() {
  appBackgroundedAt = Date.now();
  document.documentElement.classList.add('security-private');
  if (el['security-privacy-cover']) el['security-privacy-cover'].hidden = false;
}

function handleSecurityForeground() {
  const settings = getSecuritySettings();
  if (!appBackgroundedAt) {
    if (!appLocked) hidePrivacyCover();
    return;
  }
  const elapsed = Date.now() - appBackgroundedAt;
  appBackgroundedAt = 0;
  const threshold = settings.autoLockMinutes * 60 * 1000;
  if (settings.pinEnabled && (settings.autoLockMinutes === 0 || elapsed >= threshold)) {
    lockApplication('timeout');
  } else if (!appLocked) {
    hidePrivacyCover();
  }
}

function lockApplication(reason = 'manual') {
  if (!getSecuritySettings().pinEnabled) return;
  setApplicationLocked(true);
  if (el['security-unlock-message']) {
    el['security-unlock-message'].textContent =
      reason === 'timeout'
        ? 'Aplikacja została automatycznie zablokowana.'
        : 'Wpisz PIN, aby kontynuować.';
  }
}

function setApplicationLocked(locked) {
  appLocked = Boolean(locked);
  document.documentElement.classList.toggle('security-locked', appLocked);
  const appShell = document.querySelector('.app-shell');
  if (appShell) appShell.inert = appLocked;
  if (el['security-lock-screen']) el['security-lock-screen'].hidden = !appLocked;
  if (appLocked) {
    document.documentElement.classList.add('security-private');
    if (el['security-privacy-cover']) el['security-privacy-cover'].hidden = false;
    window.setTimeout(() => el['security-unlock-pin']?.focus(), 40);
  } else {
    failedUnlockAttempts = 0;
    unlockBlockedUntil = 0;
    if (el['security-unlock-pin']) el['security-unlock-pin'].value = '';
    if (el['security-unlock-error']) el['security-unlock-error'].textContent = '';
    hidePrivacyCover();
  }
}

function hidePrivacyCover() {
  document.documentElement.classList.remove('security-private');
  if (el['security-privacy-cover']) el['security-privacy-cover'].hidden = true;
}

async function unlockWithPin(event) {
  event.preventDefault();
  const remaining = unlockBlockedUntil - Date.now();
  if (remaining > 0) {
    setUnlockError(`Spróbuj ponownie za ${Math.ceil(remaining / 1000)} s.`);
    return;
  }
  const pin = String(el['security-unlock-pin']?.value || '');
  if (await verifyPin(pin)) {
    setApplicationLocked(false);
    handleAppResume();
    return;
  }
  failedUnlockAttempts += 1;
  if (failedUnlockAttempts >= 5) {
    unlockBlockedUntil = Date.now() + 30000;
    failedUnlockAttempts = 0;
    setUnlockError('Zbyt wiele prób. Odblokowanie PIN-em wstrzymano na 30 sekund.');
  } else {
    setUnlockError(`Nieprawidłowy PIN. Pozostało prób: ${5 - failedUnlockAttempts}.`);
  }
  if (el['security-unlock-pin']) {
    el['security-unlock-pin'].value = '';
    el['security-unlock-pin'].focus();
  }
}

async function unlockWithBiometrics() {
  const result = await window.NativeBridge?.requestBiometricUnlock?.();
  if (result?.success) {
    setApplicationLocked(false);
    handleAppResume();
  } else {
    setUnlockError('Nie udało się potwierdzić biometrii. Użyj PIN-u.');
  }
}

function setUnlockError(message) {
  if (el['security-unlock-error']) el['security-unlock-error'].textContent = message;
}

async function verifyPin(pin) {
  const settings = getSecuritySettings();
  if (!settings.pinEnabled || !/^\d{6,12}$/.test(String(pin || ''))) return false;
  const candidate = await derivePinHash(pin, settings.pinSalt);
  return constantTimeEqual(candidate, settings.pinHash);
}

function validatePin(pin) {
  if (!/^\d{6,12}$/.test(String(pin || ''))) {
    throw new Error('PIN musi zawierać od 6 do 12 cyfr.');
  }
}

function clearSecurityPinFields() {
  ['security-current-pin', 'security-new-pin', 'security-confirm-pin'].forEach((id) => {
    if (el[id]) el[id].value = '';
  });
}

async function randomBase64(byteCount) {
  const nativeValue = window.NativeBridge?.randomBase64?.(byteCount) || '';
  if (nativeValue) return nativeValue;
  const bytes = crypto.getRandomValues(new Uint8Array(byteCount));
  return bytesToBase64(bytes);
}

async function derivePinHash(pin, saltBase64) {
  const nativeValue = window.NativeBridge?.pinHash?.(pin, saltBase64) || '';
  if (nativeValue) return nativeValue;
  const keyMaterial = await crypto.subtle.importKey('raw', utf8Bytes(pin), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: base64ToBytes(saltBase64),
      iterations: PBKDF2_ITERATIONS,
    },
    keyMaterial,
    256
  );
  return bytesToBase64(new Uint8Array(bits));
}

function constantTimeEqual(left, right) {
  const first = String(left || '');
  const second = String(right || '');
  let difference = first.length ^ second.length;
  const length = Math.max(first.length, second.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (first.charCodeAt(index) || 0) ^ (second.charCodeAt(index) || 0);
  }
  return difference === 0;
}

// Kopie przenośne są szyfrowane przed opuszczeniem urządzenia.
async function encryptBackupPayload(payload, password) {
  validateBackupPassword(password);
  const plaintext = JSON.stringify(payload);
  if (utf8Bytes(plaintext).byteLength > MAX_BACKUP_FILE_SIZE) {
    throw new Error('Kopia jest zbyt duża. Maksymalny rozmiar danych to 10 MB.');
  }
  const nativeResult = window.NativeBridge?.encryptBackup?.(plaintext, password);
  if (nativeResult?.ok) return JSON.parse(nativeResult.value);
  if (nativeResult && nativeResult.error !== 'unsupported') {
    throw new Error('Nie udało się zaszyfrować kopii na urządzeniu.');
  }

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveBackupKey(password, salt, PBKDF2_ITERATIONS, ['encrypt']);
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: utf8Bytes(ENCRYPTED_BACKUP_AAD),
      tagLength: 128,
    },
    key,
    utf8Bytes(plaintext)
  );
  return {
    application: 'Dzienniczek Hormonu',
    encryptedBackupFormatVersion: ENCRYPTED_BACKUP_FORMAT_VERSION,
    kdf: {
      name: 'PBKDF2',
      hash: 'SHA-256',
      iterations: PBKDF2_ITERATIONS,
      salt: bytesToBase64(salt),
    },
    cipher: { name: 'AES-GCM', iv: bytesToBase64(iv) },
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

async function decryptBackupEnvelope(envelope, password) {
  validateBackupPassword(password);
  validateEncryptedBackupEnvelope(envelope);
  const serialized = JSON.stringify(envelope);
  const nativeResult = window.NativeBridge?.decryptBackup?.(serialized, password);
  let plaintext;
  if (nativeResult?.ok) {
    plaintext = nativeResult.value;
  } else if (nativeResult && nativeResult.error !== 'unsupported') {
    throw new Error('Nieprawidłowe hasło albo uszkodzona kopia.');
  } else {
    try {
      const salt = base64ToBytes(envelope.kdf.salt);
      const iv = base64ToBytes(envelope.cipher.iv);
      const ciphertext = base64ToBytes(envelope.ciphertext);
      const key = await deriveBackupKey(password, salt, envelope.kdf.iterations, ['decrypt']);
      const decrypted = await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv,
          additionalData: utf8Bytes(ENCRYPTED_BACKUP_AAD),
          tagLength: 128,
        },
        key,
        ciphertext
      );
      plaintext = new TextDecoder().decode(decrypted);
    } catch {
      throw new Error('Nieprawidłowe hasło albo uszkodzona kopia.');
    }
  }
  const parsed = JSON.parse(plaintext);
  assertSafeJsonValue(parsed);
  return parsed;
}

function isEncryptedBackupEnvelope(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Number(value.encryptedBackupFormatVersion) === ENCRYPTED_BACKUP_FORMAT_VERSION
  );
}

function validateEncryptedBackupEnvelope(envelope) {
  if (
    !isEncryptedBackupEnvelope(envelope) ||
    envelope.application !== 'Dzienniczek Hormonu' ||
    envelope.kdf?.name !== 'PBKDF2' ||
    envelope.kdf?.hash !== 'SHA-256' ||
    !Number.isInteger(envelope.kdf?.iterations) ||
    envelope.kdf.iterations < 100000 ||
    envelope.kdf.iterations > 1000000 ||
    envelope.cipher?.name !== 'AES-GCM' ||
    !isValidBase64(envelope.kdf?.salt, 16) ||
    !isValidBase64(envelope.cipher?.iv, 12) ||
    !isValidBase64(envelope.ciphertext) ||
    base64ToBytes(envelope.ciphertext).length < 16
  ) {
    throw new Error('Nieprawidłowy format zaszyfrowanej kopii.');
  }
}

function validateBackupPassword(password) {
  const value = String(password || '');
  if (value.length < BACKUP_PASSWORD_MIN_LENGTH || value.length > 256) {
    throw new Error('Hasło kopii musi mieć od 8 do 256 znaków.');
  }
}

async function deriveBackupKey(password, salt, iterations, usages) {
  const material = await crypto.subtle.importKey('raw', utf8Bytes(password), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    usages
  );
}

function assertSafeJsonValue(root) {
  const forbiddenKeys = new Set(['__proto__', 'prototype', 'constructor']);
  const stack = [{ value: root, depth: 0 }];
  let nodes = 0;
  while (stack.length) {
    const { value, depth } = stack.pop();
    nodes += 1;
    if (nodes > 250000) throw new Error('Plik zawiera zbyt wiele elementów.');
    if (depth > 30) throw new Error('Plik ma zbyt głęboką strukturę.');
    if (typeof value === 'string' && value.length > MAX_BACKUP_FILE_SIZE * 2) {
      throw new Error('Plik zawiera zbyt długą wartość tekstową.');
    }
    if (!value || typeof value !== 'object') continue;
    const keys = Object.keys(value);
    if (keys.length > 100000) throw new Error('Plik zawiera zbyt wiele pól.');
    for (const key of keys) {
      if (forbiddenKeys.has(key)) throw new Error('Plik zawiera niedozwolone pole.');
      if (key.length > 200) throw new Error('Plik zawiera nieprawidłową nazwę pola.');
      stack.push({ value: value[key], depth: depth + 1 });
    }
  }
  return true;
}

function utf8Bytes(value) {
  return new TextEncoder().encode(String(value));
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(String(value || ''));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function isValidBase64(value, expectedBytes = 0) {
  if (typeof value !== 'string' || !value || value.length > MAX_BACKUP_FILE_SIZE * 2) return false;
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    return false;
  }
  try {
    const bytes = base64ToBytes(value);
    return expectedBytes ? bytes.length === expectedBytes : bytes.length > 0;
  } catch {
    return false;
  }
}
let profileEditorIcon = DEFAULT_PROFILE_ICON;
let profileEditorColor = DEFAULT_PROFILE_COLOR;
let pendingDeleteProfileId = '';

function renderProfileControls() {
  const activeProfile = getActiveProfile();
  el['active-profile-name'].textContent = activeProfile.name;
  el['active-profile-avatar'].textContent = activeProfile.icon;
  el['active-profile-avatar'].dataset.profileColor = activeProfile.color;
  el['active-profile-button'].setAttribute(
    'aria-label',
    `Aktywny profil: ${activeProfile.name}. Zmień profil.`
  );

  const availableCount = getAvailableProfiles().length;
  const archivedCount = getArchivedProfiles().length;
  const availableText = `${availableCount} ${plural(availableCount, 'aktywny profil', 'aktywne profile', 'aktywnych profili')}`;
  el['profiles-summary'].textContent = archivedCount
    ? `${availableText} · ${archivedCount} ${plural(archivedCount, 'archiwalny', 'archiwalne', 'archiwalnych')}`
    : availableText;

  renderProfilesList();
}

function openProfilesDialog() {
  renderProfilesList();
  if (!el['profiles-dialog'].open) el['profiles-dialog'].showModal();
}

function closeProfilesDialog() {
  if (el['profiles-dialog'].open) el['profiles-dialog'].close();
}

function renderProfilesList() {
  if (!el['profiles-list']) return;
  const available = getAvailableProfiles();
  const archived = getArchivedProfiles();
  const activeId = data.activeProfileId;

  const renderProfileCard = (profile, archivedProfile = false) => {
    const active = profile.id === activeId;
    const entriesCount = profile.entries.length;
    const ampoulesCount = profile.ampoules.length;
    const meta = [
      `${entriesCount} ${plural(entriesCount, 'wpis', 'wpisy', 'wpisów')}`,
      `${ampoulesCount} ${plural(ampoulesCount, 'ampułka', 'ampułki', 'ampułek')}`,
    ].join(' · ');
    return `
        <article class="profile-list-item${active ? ' is-active' : ''}${archivedProfile ? ' is-archived' : ''}" data-profile-id="${escapeHtml(profile.id)}">
          <span class="profile-avatar profile-avatar--large" data-profile-color="${escapeHtml(profile.color)}" aria-hidden="true">${escapeHtml(profile.icon)}</span>
          <div class="profile-list-item__content">
            <div class="profile-list-item__title">
              <strong>${escapeHtml(profile.name)}</strong>
              ${active ? '<span class="profile-state-badge">Aktywny</span>' : ''}
              ${archivedProfile ? '<span class="profile-state-badge profile-state-badge--archived">Archiwum</span>' : ''}
            </div>
            <span>${escapeHtml(meta)}</span>
          </div>
          <div class="profile-list-item__actions">
            ${!archivedProfile && !active ? `<button class="mini-button" type="button" data-profile-action="select" data-profile-id="${escapeHtml(profile.id)}">Wybierz</button>` : ''}
            <button class="mini-button" type="button" data-profile-action="edit" data-profile-id="${escapeHtml(profile.id)}">Edytuj</button>
            ${
              archivedProfile
                ? `<button class="mini-button" type="button" data-profile-action="restore" data-profile-id="${escapeHtml(profile.id)}">Przywróć</button>`
                : `<button class="mini-button" type="button" data-profile-action="archive" data-profile-id="${escapeHtml(profile.id)}">Archiwizuj</button>`
            }
            <button class="mini-button mini-button--danger" type="button" data-profile-action="delete" data-profile-id="${escapeHtml(profile.id)}">Usuń</button>
          </div>
        </article>
      `;
  };

  let html = '<section class="profiles-section"><h3>Aktywne profile</h3>';
  html += available.map((profile) => renderProfileCard(profile)).join('');
  html += '</section>';
  if (archived.length) {
    html += '<section class="profiles-section profiles-section--archived"><h3>Archiwum</h3>';
    html += archived.map((profile) => renderProfileCard(profile, true)).join('');
    html += '</section>';
  }
  el['profiles-list'].innerHTML = html;
  el['add-profile-button'].disabled = data.profiles.length >= MAX_PROFILES;
  el['add-profile-button'].title =
    data.profiles.length >= MAX_PROFILES
      ? `Osiągnięto limit ${MAX_PROFILES} profili.`
      : 'Dodaj nowy profil';
}

function handleProfilesListAction(event) {
  const button = event.target.closest('[data-profile-action][data-profile-id]');
  if (!button) return;
  const profileId = button.dataset.profileId;
  const action = button.dataset.profileAction;
  if (action === 'select') selectProfileFromDialog(profileId);
  else if (action === 'edit') openProfileEditor(profileId);
  else if (action === 'archive') archiveProfile(profileId);
  else if (action === 'restore') restoreProfile(profileId);
  else if (action === 'delete') openProfileDeleteDialog(profileId);
}

function selectProfileFromDialog(profileId) {
  const profile = getProfileById(profileId);
  if (!profile || profile.archivedAt) return;
  closeProfilesDialog();
  todayDashboardMode = 'profile';
  if (setActiveProfileId(profileId, { refresh: true })) {
    showToast(`Wybrano profil: ${profile.name}.`, 'success');
  }
}

function openProfileEditor(profileId = '') {
  const profile = profileId ? getProfileById(profileId) : null;
  if (!profile && data.profiles.length >= MAX_PROFILES) {
    showToast(`Można utworzyć maksymalnie ${MAX_PROFILES} profili.`, 'error');
    return;
  }

  profileEditorIcon = profile?.icon || DEFAULT_PROFILE_ICON;
  profileEditorColor = profile?.color || DEFAULT_PROFILE_COLOR;
  el['profile-editor-title'].textContent = profile ? 'Edytuj profil' : 'Dodaj profil';
  el['profile-editor-id'].value = profile?.id || '';
  el['profile-name-input'].value = profile?.name || '';
  renderProfileEditorChoices();
  closeProfilesDialog();
  if (!el['profile-editor-dialog'].open) el['profile-editor-dialog'].showModal();
  window.setTimeout(() => el['profile-name-input'].focus(), 0);
}

function closeProfileEditor() {
  if (el['profile-editor-dialog'].open) el['profile-editor-dialog'].close();
  openProfilesDialog();
}

function renderProfileEditorChoices() {
  el['profile-icon-options'].querySelectorAll('[data-profile-icon]').forEach((button) => {
    const active = button.dataset.profileIcon === profileEditorIcon;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  el['profile-color-options'].querySelectorAll('[data-profile-color]').forEach((button) => {
    const active = button.dataset.profileColor === profileEditorColor;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function handleProfileIconSelection(event) {
  const button = event.target.closest('[data-profile-icon]');
  if (!button) return;
  profileEditorIcon = sanitizeProfileIcon(button.dataset.profileIcon);
  renderProfileEditorChoices();
}

function handleProfileColorSelection(event) {
  const button = event.target.closest('[data-profile-color]');
  if (!button) return;
  profileEditorColor = sanitizeProfileColor(button.dataset.profileColor);
  renderProfileEditorChoices();
}

function saveProfileEditor(event) {
  event.preventDefault();
  const profileId = sanitizeProfileId(el['profile-editor-id'].value);
  const name = sanitizeProfileName(el['profile-name-input'].value);
  if (!name) {
    showToast('Wpisz nazwę profilu.', 'error');
    el['profile-name-input'].focus();
    return;
  }
  if (isProfileNameTaken(name, profileId)) {
    showToast('Profil o takiej nazwie już istnieje.', 'error');
    el['profile-name-input'].focus();
    return;
  }

  if (profileId) {
    const profile = getProfileById(profileId);
    if (!profile) {
      showToast('Nie znaleziono profilu do edycji.', 'error');
      return;
    }
    const result = updateProfileData(profileId, {
      name,
      icon: profileEditorIcon,
      color: profileEditorColor,
    });
    if (!result.ok) return;
    el['profile-editor-dialog'].close();
    renderAll();
    syncReminderStateWithServiceWorker();
    openProfilesDialog();
    showToast(`Zapisano profil: ${name}.`, 'success');
    return;
  }

  if (data.profiles.length >= MAX_PROFILES) {
    showToast(`Można utworzyć maksymalnie ${MAX_PROFILES} profili.`, 'error');
    return;
  }
  const result = addProfileData({ name, icon: profileEditorIcon, color: profileEditorColor });
  if (!result.ok) return;
  todayDashboardMode = 'profile';
  el['profile-editor-dialog'].close();
  resetQuickDraftForToday();
  renderAll();
  scheduleDailyReminder();
  syncReminderStateWithServiceWorker();
  openProfilesDialog();
  showToast(`Dodano profil: ${name}.`, 'success');
}

function archiveProfile(profileId) {
  const profile = getProfileById(profileId);
  if (!profile || profile.archivedAt) return;
  const available = getAvailableProfiles();
  if (available.length <= 1) {
    showToast('Nie można zarchiwizować jedynego aktywnego profilu.', 'error');
    return;
  }
  if (
    !window.confirm(
      `Archiwizować profil „${profile.name}”? Historia i ustawienia zostaną zachowane.`
    )
  )
    return;

  const result = archiveProfileData(profileId);
  if (!result.ok) return;
  resetQuickDraftForToday();
  renderAll();
  renderProfilesList();
  scheduleDailyReminder();
  syncReminderStateWithServiceWorker();
  showToast(`Profil „${profile.name}” przeniesiono do archiwum.`, 'success');
}

function restoreProfile(profileId) {
  const profile = getProfileById(profileId);
  if (!profile || !profile.archivedAt) return;
  const result = restoreProfileData(profileId);
  if (!result.ok) return;
  renderAll();
  renderProfilesList();
  scheduleDailyReminder();
  syncReminderStateWithServiceWorker();
  showToast(`Przywrócono profil „${profile.name}”.`, 'success');
}

function openProfileDeleteDialog(profileId) {
  const profile = getProfileById(profileId);
  if (!profile) return;
  if (data.profiles.length <= 1) {
    showToast('Nie można usunąć jedynego profilu.', 'error');
    return;
  }
  const otherAvailable = getAvailableProfiles().filter((item) => item.id !== profile.id);
  if (data.activeProfileId === profile.id && !otherAvailable.length) {
    showToast('Najpierw przywróć lub utwórz inny aktywny profil.', 'error');
    return;
  }

  pendingDeleteProfileId = profile.id;
  el['profile-delete-name'].textContent = profile.name;
  el['profile-delete-input'].value = '';
  el['profile-delete-warning'].innerHTML = `
      <strong>Usunięte zostaną wszystkie dane profilu „${escapeHtml(profile.name)}”.</strong>
      <span>${profile.entries.length} ${plural(profile.entries.length, 'wpis', 'wpisy', 'wpisów')}, ${profile.ampoules.length} ${plural(profile.ampoules.length, 'ampułka', 'ampułki', 'ampułek')} oraz wszystkie ustawienia. Tej operacji nie można cofnąć.</span>
    `;
  updateProfileDeleteButton();
  closeProfilesDialog();
  if (!el['profile-delete-dialog'].open) el['profile-delete-dialog'].showModal();
  window.setTimeout(() => el['profile-delete-input'].focus(), 0);
}

function closeProfileDeleteDialog() {
  pendingDeleteProfileId = '';
  if (el['profile-delete-dialog'].open) el['profile-delete-dialog'].close();
  openProfilesDialog();
}

function updateProfileDeleteButton() {
  const profile = getProfileById(pendingDeleteProfileId);
  el['profile-delete-confirm-button'].disabled =
    !profile || el['profile-delete-input'].value !== profile.name;
}

function confirmProfileDeletion() {
  const profile = getProfileById(pendingDeleteProfileId);
  if (!profile || el['profile-delete-input'].value !== profile.name) return;
  if (data.profiles.length <= 1) {
    showToast('Nie można usunąć jedynego profilu.', 'error');
    return;
  }

  const result = deleteProfileData(profile.id);
  if (!result.ok) return;

  pendingDeleteProfileId = '';
  el['profile-delete-dialog'].close();
  resetQuickDraftForToday();
  renderAll();
  scheduleDailyReminder();
  syncReminderStateWithServiceWorker();
  openProfilesDialog();
  showToast(`Usunięto profil „${profile.name}”.`, 'success');
}
function renderProfileHealthDashboard() {
  if (!el['profile-health-name']) return;
  const profile = getActiveProfile();
  const profileChanged = el['profile-health-name'].dataset.profileId !== profile.id;
  const latestMeasurements = getLatestProfileMeasurements(profile);
  const regularity = buildProfileRegularityStats(profile, 30);
  const ampouleStats = buildProfileAmpouleUsageStats(profile);

  el['profile-health-name'].dataset.profileId = profile.id;
  el['profile-health-name'].textContent = profile.name;
  el['profile-health-avatar'].textContent = profile.icon;
  el['profile-health-avatar'].dataset.profileColor = profile.color;
  el['profile-current-dose'].textContent =
    `${formatDose(profile.settings.defaultDose)} ${profile.settings.unit}`;
  el['profile-latest-height'].textContent = latestMeasurements.height
    ? `${formatDose(latestMeasurements.height.heightCm)} cm`
    : 'Brak pomiaru';
  el['profile-latest-height'].title = latestMeasurements.height
    ? `Pomiar z ${formatDateLong(latestMeasurements.height.date)}`
    : '';
  el['profile-latest-weight'].textContent = latestMeasurements.weight
    ? `${formatDose(latestMeasurements.weight.weightKg)} kg`
    : 'Brak pomiaru';
  el['profile-latest-weight'].title = latestMeasurements.weight
    ? `Pomiar z ${formatDateLong(latestMeasurements.weight.date)}`
    : '';
  el['profile-regularity-rate'].textContent = `${regularity.regularityPercent}%`;

  renderProfileMedicalForm(profile);
  renderProfileRegularity(regularity);
  renderProfileMeasurements(profile, profileChanged);
  renderProfileDoseHistory(profile, profileChanged);
  renderProfileAmpouleStats(ampouleStats);

  if (profileChanged || !el['settings-dose-effective-date'].value) {
    el['settings-dose-effective-date'].value = localDateISO();
    el['settings-dose-change-note'].value = '';
  }
}

function renderProfileMedicalForm(profile) {
  const medical = profile.medical;
  el['profile-birth-date'].value = medical.birthDate;
  el['profile-doctor-name'].value = medical.doctorName;
  el['profile-clinic-name'].value = medical.clinicName;
  el['profile-medication-name'].value = medical.medicationName;
  el['profile-diagnosis'].value = medical.diagnosis;
  el['profile-medical-notes'].value = medical.notes;
}

function renderProfileRegularity(stats) {
  el['profile-regularity-summary'].textContent = `${stats.given}/${stats.totalDays} dni`;
  el['profile-regularity-details'].textContent =
    `Podano: ${stats.given} · Pominięto: ${stats.skipped} · Brak wpisu: ${stats.missing} · Udokumentowano: ${stats.documentedPercent}% dni.`;
  el['profile-regularity-chart'].innerHTML = stats.days
    .map((day) => {
      const label =
        day.status === 'given'
          ? 'podano'
          : day.status === 'skipped'
            ? 'pominięto'
            : 'brak wpisu';
      return `
        <span class="regularity-day regularity-day--${day.status}" role="listitem" title="${escapeHtml(formatDateLong(day.date))}: ${label}">
          <span aria-hidden="true">${parseISODate(day.date).getDate()}</span>
          <span class="sr-only">${escapeHtml(formatDateLong(day.date))}: ${label}</span>
        </span>`;
    })
    .join('');
}

function renderProfileMeasurements(profile, profileChanged) {
  if (profileChanged || !el['profile-measurement-date'].value) {
    el['profile-measurement-date'].value = localDateISO();
    el['profile-height-cm'].value = '';
    el['profile-weight-kg'].value = '';
    el['profile-measurement-note'].value = '';
  }
  const measurements = profile.measurements;
  if (!measurements.length) {
    el['profile-measurement-list'].innerHTML =
      '<div class="empty-state empty-state--compact"><strong>Brak pomiarów</strong><span>Dodaj pierwszy pomiar wzrostu lub masy.</span></div>';
    return;
  }
  el['profile-measurement-list'].innerHTML = measurements
    .slice(0, 12)
    .map((measurement, index) => {
      const previous = measurements[index + 1] || null;
      return `
        <article class="profile-record-item">
          <div class="profile-record-item__date"><strong>${escapeHtml(formatDateShort(measurement.date))}</strong><span>${escapeHtml(formatProfileMeasurementDelta(measurement, previous))}</span></div>
          <div class="profile-record-item__values">
            ${measurement.heightCm ? `<span><strong>${escapeHtml(formatDose(measurement.heightCm))}</strong> cm</span>` : ''}
            ${measurement.weightKg ? `<span><strong>${escapeHtml(formatDose(measurement.weightKg))}</strong> kg</span>` : ''}
          </div>
          ${measurement.note ? `<p>${escapeHtml(measurement.note)}</p>` : ''}
          <button class="table-action table-action--danger" type="button" data-measurement-delete="${measurement.id}">${iconSvg('trash')} Usuń</button>
        </article>`;
    })
    .join('');
}

function formatProfileMeasurementDelta(measurement, previous) {
  if (!previous) return 'pierwszy zapisany pomiar';
  const changes = [];
  const heightChange = decimalToSignedHealthChange(measurement.heightCm, previous.heightCm);
  const weightChange = decimalToSignedHealthChange(measurement.weightKg, previous.weightKg);
  if (heightChange) changes.push(`${heightChange} cm`);
  if (weightChange) changes.push(`${weightChange} kg`);
  return changes.length ? `zmiana: ${changes.join(' · ')}` : 'bez porównywalnej zmiany';
}

function decimalToSignedHealthChange(current, previous) {
  if (!current || !previous) return '';
  const difference = decimalToNumber(current) - decimalToNumber(previous);
  if (Math.abs(difference) < 0.005) return '0';
  const formatted = Math.round(difference * 100) / 100;
  return `${formatted > 0 ? '+' : ''}${String(formatted).replace('.', ',')}`;
}

function renderProfileDoseHistory(profile, profileChanged) {
  if (profileChanged || !el['profile-dose-history-date'].value) {
    el['profile-dose-history-date'].value = localDateISO();
    el['profile-dose-history-value'].value = profile.settings.defaultDose;
    el['profile-dose-history-unit'].value = profile.settings.unit;
    el['profile-dose-history-note'].value = '';
  }
  if (!profile.doseHistory.length) {
    el['profile-dose-history-list'].innerHTML =
      '<div class="empty-state empty-state--compact"><strong>Brak zapisanych zmian</strong><span>Kolejna zmiana aktualnej dawki zostanie dodana automatycznie.</span></div>';
    return;
  }
  el['profile-dose-history-list'].innerHTML = profile.doseHistory
    .slice(0, 12)
    .map(
      (change) => `
        <article class="profile-record-item profile-dose-change-item">
          <div class="profile-record-item__date"><strong>${escapeHtml(formatDateShort(change.date))}</strong><span>obowiązuje od tej daty</span></div>
          <div class="profile-record-item__values"><span><strong>${escapeHtml(formatDose(change.dose))}</strong> ${escapeHtml(change.unit)}</span></div>
          ${change.note ? `<p>${escapeHtml(change.note)}</p>` : ''}
          <button class="table-action table-action--danger" type="button" data-dose-change-delete="${change.id}">${iconSvg('trash')} Usuń</button>
        </article>`
    )
    .join('');
}

function renderProfileAmpouleStats(stats) {
  el['profile-ampoules-opened'].textContent = String(stats.opened);
  el['profile-ampoules-finished'].textContent = String(stats.finished);
  el['profile-ampoules-used'].textContent = `${formatMl(stats.registeredUsedMl)} ml`;
  el['profile-ampoule-active-remaining'].textContent = stats.hasActiveAmpoule
    ? `${formatMl(stats.activeRemainingMl)} ml`
    : 'Brak aktywnej';
  el['profile-ampoule-stats-note'].textContent = stats.measuredDoses
    ? `Zużycie obliczono z ${stats.measuredDoses} ${plural(stats.measuredDoses, 'podania', 'podań', 'podań')} z zapisaną wartością ml.`
    : 'Brak podań z zapisaną wartością zużycia w ml.';
}

function saveProfileMedical(event) {
  event.preventDefault();
  const birthDate = el['profile-birth-date'].value;
  if (birthDate && (!isValidIsoDate(birthDate) || birthDate > localDateISO())) {
    showToast('Podaj prawidłową datę urodzenia, nie późniejszą niż dzisiaj.', 'error');
    return;
  }
  const profile = getActiveProfile();
  const previous = structuredCloneSafe(profile.medical);
  const previousUpdatedAt = profile.updatedAt;
  profile.medical = sanitizeProfileMedical({
    birthDate,
    doctorName: el['profile-doctor-name'].value,
    clinicName: el['profile-clinic-name'].value,
    medicationName: el['profile-medication-name'].value,
    diagnosis: el['profile-diagnosis'].value,
    notes: el['profile-medical-notes'].value,
  });
  profile.updatedAt = new Date().toISOString();
  if (!persistData()) {
    profile.medical = previous;
    profile.updatedAt = previousUpdatedAt;
    return;
  }
  renderAll();
  showToast('Informacje medyczne zostały zapisane.', 'success');
}

function saveProfileMeasurement(event) {
  event.preventDefault();
  const date = el['profile-measurement-date'].value;
  const heightCm = normalizeHealthDecimal(el['profile-height-cm'].value, 30, 250);
  const weightKg = normalizeHealthDecimal(el['profile-weight-kg'].value, 1, 300);
  if (!isValidIsoDate(date) || date > localDateISO()) {
    showToast('Podaj prawidłową datę pomiaru, nie późniejszą niż dzisiaj.', 'error');
    return;
  }
  if (!heightCm && !weightKg) {
    showToast('Podaj prawidłowy wzrost lub masę.', 'error');
    return;
  }
  const profile = getActiveProfile();
  const previous = structuredCloneSafe(profile.measurements);
  const previousUpdatedAt = profile.updatedAt;
  const saved = upsertProfileMeasurement(profile, {
    date,
    heightCm,
    weightKg,
    note: el['profile-measurement-note'].value,
  });
  if (!saved) {
    showToast('Nie udało się zapisać pomiaru.', 'error');
    return;
  }
  profile.updatedAt = new Date().toISOString();
  if (!persistData()) {
    profile.measurements = previous;
    profile.updatedAt = previousUpdatedAt;
    return;
  }
  el['profile-height-cm'].value = '';
  el['profile-weight-kg'].value = '';
  el['profile-measurement-note'].value = '';
  renderAll();
  showToast('Pomiar został zapisany.', 'success');
}

function handleProfileMeasurementAction(event) {
  const button = event.target.closest('[data-measurement-delete]');
  if (!button) return;
  const profile = getActiveProfile();
  const measurement = profile.measurements.find((item) => item.id === button.dataset.measurementDelete);
  if (!measurement || !window.confirm(`Usunąć pomiar z ${formatDateShort(measurement.date)}?`)) return;
  const previous = profile.measurements;
  const previousUpdatedAt = profile.updatedAt;
  profile.measurements = profile.measurements.filter((item) => item.id !== measurement.id);
  profile.updatedAt = new Date().toISOString();
  if (!persistData()) {
    profile.measurements = previous;
    profile.updatedAt = previousUpdatedAt;
    return;
  }
  renderAll();
  showToast('Pomiar został usunięty.', 'success');
}

function saveProfileDoseHistoryEntry(event) {
  event.preventDefault();
  const date = el['profile-dose-history-date'].value;
  const dose = normalizeDose(el['profile-dose-history-value'].value);
  const unit = el['profile-dose-history-unit'].value;
  if (!isValidIsoDate(date) || date > localDateISO() || !dose || !ALLOWED_UNITS.has(unit)) {
    showToast('Podaj prawidłową datę, dawkę i jednostkę.', 'error');
    return;
  }
  const profile = getActiveProfile();
  const previous = structuredCloneSafe(profile.doseHistory);
  const previousUpdatedAt = profile.updatedAt;
  const saved = upsertProfileDoseChange(profile, {
    date,
    dose,
    unit,
    note: el['profile-dose-history-note'].value,
  });
  if (!saved) {
    showToast('Nie udało się zapisać zmiany dawki.', 'error');
    return;
  }
  profile.updatedAt = new Date().toISOString();
  if (!persistData()) {
    profile.doseHistory = previous;
    profile.updatedAt = previousUpdatedAt;
    return;
  }
  el['profile-dose-history-note'].value = '';
  renderAll();
  showToast('Zmiana dawki została dodana do historii.', 'success');
}

function handleProfileDoseHistoryAction(event) {
  const button = event.target.closest('[data-dose-change-delete]');
  if (!button) return;
  const profile = getActiveProfile();
  const change = profile.doseHistory.find((item) => item.id === button.dataset.doseChangeDelete);
  if (!change || !window.confirm(`Usunąć zmianę dawki z ${formatDateShort(change.date)}?`)) return;
  const previous = profile.doseHistory;
  const previousUpdatedAt = profile.updatedAt;
  profile.doseHistory = profile.doseHistory.filter((item) => item.id !== change.id);
  profile.updatedAt = new Date().toISOString();
  if (!persistData()) {
    profile.doseHistory = previous;
    profile.updatedAt = previousUpdatedAt;
    return;
  }
  renderAll();
  showToast('Zmiana dawki została usunięta z historii.', 'success');
}

function prepareProfileDoctorReport(mode = 'preview') {
  const profile = getActiveProfile();
  reportProfileScope = profile.id;
  renderReportConfiguration();
  el['report-profile-filter'].value = profile.id;
  el['report-date-from'].value = '';
  el['report-date-to'].value = '';
  el['report-include-ampoules'].checked = true;
  handleReportConfigurationChange();
  if (mode === 'export') openExportReportPanel(el['profile-doctor-export-button']);
  else openReportPreview(el['profile-doctor-report-button']);
}
let draggedInjectionOrderId = '';
let draggedInjectionOrderDropAfter = false;
let injectionOrderPointerState = null;

function saveInjectionOrder(nextOrder, { render = true, notify = true } = {}) {
  const profile = getActiveProfile();
  const previous = structuredCloneSafe(profile.injectionOrder);
  const previousUpdatedAt = profile.updatedAt;
  profile.injectionOrder = sanitizeInjectionOrder(nextOrder);
  profile.updatedAt = new Date().toISOString();
  if (!persistData()) {
    profile.injectionOrder = previous;
    profile.updatedAt = previousUpdatedAt;
    return false;
  }
  if (render) {
    renderInjectionOrderSettings();
    renderToday();
  }
  if (notify) showToast('Zapisano kolejność miejsc wkłucia.', 'success');
  return true;
}

function addInjectionOrderItem(side, site, options = {}) {
  if (!ALLOWED_SIDES.has(side) || !ALLOWED_SITES.has(site)) return false;
  const next = [...data.injectionOrder, { id: createId(), side, site, enabled: true }];
  return saveInjectionOrder(next, options);
}

function moveInjectionOrderItem(itemId, direction, options = {}) {
  const index = data.injectionOrder.findIndex((item) => item.id === itemId);
  if (index < 0) return false;
  const target = direction === 'up' ? index - 1 : direction === 'down' ? index + 1 : -1;
  if (target < 0 || target >= data.injectionOrder.length) return false;
  const next = structuredCloneSafe(data.injectionOrder);
  [next[index], next[target]] = [next[target], next[index]];
  return saveInjectionOrder(next, { notify: false, ...options });
}

function moveInjectionOrderItemRelative(itemId, targetId, placeAfter = false, options = {}) {
  if (!itemId || !targetId || itemId === targetId) return false;
  const next = structuredCloneSafe(data.injectionOrder);
  const sourceIndex = next.findIndex((item) => item.id === itemId);
  if (sourceIndex < 0 || !next.some((item) => item.id === targetId)) return false;
  const [item] = next.splice(sourceIndex, 1);
  const targetIndex = next.findIndex((entry) => entry.id === targetId);
  if (targetIndex < 0) return false;
  next.splice(targetIndex + (placeAfter ? 1 : 0), 0, item);
  return saveInjectionOrder(next, { notify: false, ...options });
}

function setInjectionOrderItemEnabled(itemId, enabled, options = {}) {
  const next = structuredCloneSafe(data.injectionOrder);
  const item = next.find((entry) => entry.id === itemId);
  if (!item) return false;
  item.enabled = Boolean(enabled);
  const saved = saveInjectionOrder(next, { notify: false, ...options });
  if (saved && !next.some((entry) => entry.enabled)) {
    showToast(
      'Wyłączono wszystkie miejsca. Aplikacja nie zaproponuje miejsca, dopóki nie włączysz co najmniej jednego.',
      'error',
      7000
    );
  }
  return saved;
}

function duplicateInjectionOrderItem(itemId, options = {}) {
  const index = data.injectionOrder.findIndex((item) => item.id === itemId);
  if (index < 0) return false;
  const next = structuredCloneSafe(data.injectionOrder);
  next.splice(index + 1, 0, { ...next[index], id: createId() });
  return saveInjectionOrder(next, options);
}

function removeInjectionOrderItem(itemId, options = {}) {
  if (data.injectionOrder.length <= 1) {
    showToast('Kolejność musi zawierać co najmniej jedną pozycję.', 'error');
    return false;
  }
  const next = data.injectionOrder.filter((item) => item.id !== itemId);
  if (next.length === data.injectionOrder.length) return false;
  const saved = saveInjectionOrder(next, options);
  if (saved && !next.some((item) => item.enabled)) {
    showToast(
      'Nie ma aktywnych miejsc wkłucia. Włącz co najmniej jedno miejsce, aby otrzymywać propozycje.',
      'error',
      7000
    );
  }
  return saved;
}

function resetInjectionOrder(options = {}) {
  return saveInjectionOrder(createDefaultInjectionOrder(), options);
}

function renderInjectionOrderSettings() {
  if (!el['injection-order-list']) return;
  const profile = getActiveProfile();
  const order = profile.injectionOrder;
  const enabledCount = order.filter((item) => item.enabled).length;
  el['injection-order-summary'].textContent =
    `${enabledCount} z ${order.length} ${plural(order.length, 'pozycji', 'pozycji', 'pozycji')} aktywnych dla profilu ${profile.name}`;
  if (el['injection-order-warning']) {
    el['injection-order-warning'].classList.toggle('is-hidden', enabledCount > 0);
    el['injection-order-warning'].textContent =
      enabledCount > 0
        ? ''
        : 'Brak aktywnych miejsc. Propozycje są wstrzymane — włącz co najmniej jedną pozycję.';
  }
  el['injection-order-list'].innerHTML = order
    .map(
      (item, index) => `
      <article class="injection-order-item${item.enabled ? '' : ' is-disabled'}" draggable="true" data-injection-order-id="${escapeHtml(item.id)}">
        <span class="injection-order-handle" title="Przeciągnij myszką lub palcem, aby zmienić kolejność" aria-label="Przeciągnij, aby zmienić kolejność" role="button" tabindex="0">⋮⋮</span>
        <span class="injection-order-number">${index + 1}</span>
        <div class="injection-order-label">
          <strong>${escapeHtml(capitalize(formatPlace(item.side, item.site)))}</strong>
          <small>${item.enabled ? 'Uwzględniane w propozycjach' : 'Pominięte w propozycjach'}</small>
        </div>
        <label class="injection-order-toggle" title="Włącz lub wyłącz pozycję">
          <input type="checkbox" data-injection-order-toggle="${escapeHtml(item.id)}" ${item.enabled ? 'checked' : ''}>
          <span>${item.enabled ? 'Włączone' : 'Wyłączone'}</span>
        </label>
        <div class="injection-order-actions">
          <button class="mini-button" type="button" data-injection-order-action="up" data-injection-order-id="${escapeHtml(item.id)}" ${index === 0 ? 'disabled' : ''} aria-label="Przesuń wyżej">${iconSvg('arrow-up')}</button>
          <button class="mini-button" type="button" data-injection-order-action="down" data-injection-order-id="${escapeHtml(item.id)}" ${index === order.length - 1 ? 'disabled' : ''} aria-label="Przesuń niżej">${iconSvg('arrow-down')}</button>
          <button class="mini-button" type="button" data-injection-order-action="duplicate" data-injection-order-id="${escapeHtml(item.id)}">Powtórz</button>
          <button class="mini-button mini-button--danger" type="button" data-injection-order-action="remove" data-injection-order-id="${escapeHtml(item.id)}">Usuń</button>
        </div>
      </article>
    `
    )
    .join('');
}

function handleInjectionOrderAction(event) {
  const button = event.target.closest('[data-injection-order-action][data-injection-order-id]');
  if (!button) return;
  const itemId = button.dataset.injectionOrderId;
  const action = button.dataset.injectionOrderAction;
  if (action === 'up' || action === 'down') moveInjectionOrderItem(itemId, action);
  else if (action === 'duplicate') duplicateInjectionOrderItem(itemId);
  else if (action === 'remove') removeInjectionOrderItem(itemId);
}

function handleInjectionOrderToggle(event) {
  const input = event.target.closest('[data-injection-order-toggle]');
  if (!input) return;
  setInjectionOrderItemEnabled(input.dataset.injectionOrderToggle, input.checked);
}

function clearInjectionOrderDragClasses() {
  el['injection-order-list']
    ?.querySelectorAll(
      '.is-dragging, .is-drag-target, .is-drag-target-before, .is-drag-target-after'
    )
    .forEach((item) =>
      item.classList.remove(
        'is-dragging',
        'is-drag-target',
        'is-drag-target-before',
        'is-drag-target-after'
      )
    );
}

function markInjectionOrderDropTarget(target, placeAfter) {
  clearInjectionOrderDragClasses();
  const sourceId = injectionOrderPointerState?.itemId || draggedInjectionOrderId;
  const source = sourceId
    ? el['injection-order-list']?.querySelector(
        `.injection-order-item[data-injection-order-id="${CSS.escape(sourceId)}"]`
      )
    : null;
  source?.classList.add('is-dragging');
  if (!target || target.dataset.injectionOrderId === sourceId) return;
  target.classList.add(
    'is-drag-target',
    placeAfter ? 'is-drag-target-after' : 'is-drag-target-before'
  );
}

function handleInjectionOrderDragStart(event) {
  const item = event.target.closest('.injection-order-item[data-injection-order-id]');
  if (!item || !el['injection-order-list'].contains(item)) return;
  draggedInjectionOrderId = item.dataset.injectionOrderId;
  draggedInjectionOrderDropAfter = false;
  item.classList.add('is-dragging');
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', draggedInjectionOrderId);
  }
}

function handleInjectionOrderDragOver(event) {
  const target = event.target.closest('.injection-order-item[data-injection-order-id]');
  if (
    !target ||
    !el['injection-order-list'].contains(target) ||
    !draggedInjectionOrderId ||
    target.dataset.injectionOrderId === draggedInjectionOrderId
  )
    return;
  event.preventDefault();
  const rect = target.getBoundingClientRect();
  draggedInjectionOrderDropAfter = event.clientY >= rect.top + rect.height / 2;
  markInjectionOrderDropTarget(target, draggedInjectionOrderDropAfter);
}

function handleInjectionOrderDrop(event) {
  const target = event.target.closest('.injection-order-item[data-injection-order-id]');
  if (!target || !el['injection-order-list'].contains(target) || !draggedInjectionOrderId) return;
  event.preventDefault();
  const sourceId = draggedInjectionOrderId;
  const targetId = target.dataset.injectionOrderId;
  const placeAfter = draggedInjectionOrderDropAfter;
  handleInjectionOrderDragEnd();
  moveInjectionOrderItemRelative(sourceId, targetId, placeAfter);
}

function handleInjectionOrderDragEnd() {
  draggedInjectionOrderId = '';
  draggedInjectionOrderDropAfter = false;
  clearInjectionOrderDragClasses();
}

function handleInjectionOrderPointerDown(event) {
  if (event.pointerType === 'mouse' || event.button !== 0 || event.isPrimary === false) return;
  const handle = event.target.closest('.injection-order-handle');
  const item = handle?.closest('.injection-order-item[data-injection-order-id]');
  if (!handle || !item) return;
  injectionOrderPointerState = {
    pointerId: event.pointerId,
    itemId: item.dataset.injectionOrderId,
    startX: event.clientX,
    startY: event.clientY,
    targetId: '',
    placeAfter: false,
    moved: false,
    captureElement: handle,
  };
  item.classList.add('is-dragging');
  try {
    handle.setPointerCapture?.(event.pointerId);
  } catch {}
  event.preventDefault();
}

function handleInjectionOrderPointerMove(event) {
  const state = injectionOrderPointerState;
  if (!state || event.pointerId !== state.pointerId) return;
  const distance = Math.hypot(event.clientX - state.startX, event.clientY - state.startY);
  if (!state.moved && distance < 6) return;
  state.moved = true;
  event.preventDefault();

  const target = document
    .elementFromPoint?.(event.clientX, event.clientY)
    ?.closest?.('.injection-order-item[data-injection-order-id]');
  if (
    !target ||
    !el['injection-order-list'].contains(target) ||
    target.dataset.injectionOrderId === state.itemId
  ) {
    state.targetId = '';
    markInjectionOrderDropTarget(null, false);
    return;
  }

  const rect = target.getBoundingClientRect();
  state.targetId = target.dataset.injectionOrderId;
  state.placeAfter = event.clientY >= rect.top + rect.height / 2;
  markInjectionOrderDropTarget(target, state.placeAfter);

  const edge = 56;
  if (event.clientY < edge) window.scrollBy?.({ top: -12, behavior: 'auto' });
  else if (event.clientY > window.innerHeight - edge)
    window.scrollBy?.({ top: 12, behavior: 'auto' });
}

function finishInjectionOrderPointerDrag(event, performMove) {
  const state = injectionOrderPointerState;
  if (!state || event.pointerId !== state.pointerId) return;
  const { itemId, targetId, placeAfter, moved, captureElement } = state;
  injectionOrderPointerState = null;
  try {
    captureElement?.releasePointerCapture?.(event.pointerId);
  } catch {}
  clearInjectionOrderDragClasses();
  if (performMove && moved && targetId)
    moveInjectionOrderItemRelative(itemId, targetId, placeAfter);
}

function handleInjectionOrderPointerUp(event) {
  finishInjectionOrderPointerDrag(event, true);
}

function handleInjectionOrderPointerCancel(event) {
  finishInjectionOrderPointerDrag(event, false);
}

function addInjectionOrderFromSettings() {
  addInjectionOrderItem(el['injection-order-side'].value, el['injection-order-site'].value);
}

function resetInjectionOrderFromSettings() {
  if (!window.confirm('Przywrócić domyślną kolejność miejsc wkłucia dla aktywnego profilu?'))
    return;
  resetInjectionOrder();
}
const SETTINGS_SECTIONS = new Set([
  'profiles',
  'treatment',
  'reminders',
  'ampoules',
  'appearance',
  'data',
  'security',
  'about',
]);
const SETTINGS_SECTION_ALIASES = new Map([
  ['injection-order', { section: 'treatment', advancedId: 'settings-advanced-injection' }],
  ['voice', { section: 'reminders', advancedId: 'settings-advanced-voice' }],
  ['permissions-info', { section: 'about', advancedId: 'settings-advanced-permissions' }],
]);
const PROFILE_SETTINGS_SECTIONS = new Set(['profiles', 'treatment', 'reminders', 'ampoules']);
let activeSettingsSection = 'profiles';
let settingsDetailOpen = false;

function isMobileSettingsLayout() {
  return Boolean(window.matchMedia?.('(max-width: 820px)').matches);
}

function handleSettingsCategoryClick(event) {
  const button = event.target.closest('[data-settings-target]');
  if (!button) return;
  openSettingsSection(button.dataset.settingsTarget);
}

function openSettingsSection(section, { focus = true } = {}) {
  const alias = SETTINGS_SECTION_ALIASES.get(section) || null;
  if (alias) section = alias.section;
  if (!SETTINGS_SECTIONS.has(section)) section = 'profiles';
  if (activeView !== 'more') switchView('more');
  activeSettingsSection = section;
  settingsDetailOpen = true;
  renderSettingsNavigation();
  const advanced = alias?.advancedId ? document.getElementById(alias.advancedId) : null;
  if (advanced) advanced.open = true;
  if (focus) {
    window.setTimeout(() => {
      const panel = document.querySelector(`[data-settings-panel="${section}"]`);
      if (isMobileSettingsLayout()) {
        el['settings-section-back-button']?.focus({ preventScroll: true });
        el['settings-section-back-button']?.scrollIntoView({ block: 'start', behavior: 'auto' });
      } else {
        const focusTarget =
          advanced?.querySelector('summary') ||
          panel?.querySelector('input, select, button, [tabindex]');
        focusTarget?.focus({ preventScroll: false });
        panel?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
    }, 40);
  }
}

function showSettingsOverview({ focus = true } = {}) {
  settingsDetailOpen = false;
  renderSettingsNavigation();
  if (focus) {
    window.setTimeout(() => {
      el['settings-category-list']
        ?.querySelector(`[data-settings-target="${activeSettingsSection}"]`)
        ?.focus({ preventScroll: true });
      el['settings-layout']?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }, 30);
  }
}

function renderSettingsNavigation() {
  if (!el['settings-layout'] || !el['settings-category-list'] || !el['settings-panels']) return;
  const mobile = isMobileSettingsLayout();
  const showDetail = settingsDetailOpen;
  el['settings-layout'].classList.toggle('is-mobile-detail', mobile && settingsDetailOpen);
  el['settings-layout'].classList.toggle('is-mobile-overview', mobile && !settingsDetailOpen);
  el['settings-layout'].classList.toggle('is-settings-detail', settingsDetailOpen);
  el['settings-layout'].classList.toggle('is-settings-overview', !settingsDetailOpen);
  if (el['settings-section-back-button']) {
    el['settings-section-back-button'].hidden = !settingsDetailOpen;
    el['settings-section-back-button'].classList.toggle('is-hidden', !settingsDetailOpen);
  }
  if (el['settings-profile-context']) {
    el['settings-profile-context'].hidden = !PROFILE_SETTINGS_SECTIONS.has(activeSettingsSection);
  }

  el['settings-category-list'].querySelectorAll('[data-settings-target]').forEach((button) => {
    const target = button.dataset.settingsTarget;
    const active = target === activeSettingsSection;
    button.id = `settings-tab-${target}`;
    button.setAttribute('aria-controls', `settings-panel-${target}`);
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
    button.tabIndex = 0;
  });

  el['settings-panels'].querySelectorAll('[data-settings-panel]').forEach((panel) => {
    const target = panel.dataset.settingsPanel;
    const active = target === activeSettingsSection;
    panel.id = `settings-panel-${target}`;
    panel.setAttribute('aria-labelledby', `settings-tab-${target}`);
    panel.hidden = !(showDetail && active);
    panel.setAttribute('aria-hidden', showDetail && active ? 'false' : 'true');
  });
}

function handleSettingsLayoutChange() {
  renderSettingsNavigation();
}
function renderTodayDashboard() {
  const profiles = getAvailableProfiles();
  if (profiles.length <= 1) todayDashboardMode = 'profile';
  renderTodayProfileSwitcher(profiles);

  const showAll = todayDashboardMode === 'all' && profiles.length > 1;
  el['all-profiles-dashboard'].hidden = !showAll;
  el['single-profile-dashboard'].hidden = showAll;
  if (showAll) renderAllProfilesDashboard(profiles);
}

function renderTodayProfileSwitcher(profiles = getAvailableProfiles()) {
  if (!el['today-profile-switcher']) return;
  const multiple = profiles.length > 1;
  el['today-profile-switcher'].hidden = !multiple;
  el['today-profile-switcher'].classList.toggle('is-single-profile', !multiple);
  if (!multiple) {
    el['today-profile-switcher'].innerHTML = '';
    return;
  }

  const buttons = [];
  if (multiple) {
    const allActive = todayDashboardMode === 'all';
    buttons.push(`
        <button class="today-profile-tab${allActive ? ' is-active' : ''}" type="button"
          data-today-profile-mode="all" aria-pressed="${String(allActive)}">
          ${iconSvg('users')}<strong>Wszyscy</strong>
        </button>
      `);
  }
  profiles.forEach((profile) => {
    const active = todayDashboardMode === 'profile' && profile.id === data.activeProfileId;
    buttons.push(`
        <button class="today-profile-tab${active ? ' is-active' : ''}" type="button"
          data-today-profile-id="${escapeHtml(profile.id)}" aria-pressed="${String(active)}">
          <span class="profile-avatar profile-avatar--tab" data-profile-color="${escapeHtml(profile.color)}" aria-hidden="true">${escapeHtml(profile.icon)}</span>
          <strong>${escapeHtml(profile.name)}</strong>
        </button>
      `);
  });
  el['today-profile-switcher'].innerHTML = buttons.join('');
}

function handleTodayProfileSwitcherClick(event) {
  const allButton = event.target.closest('[data-today-profile-mode="all"]');
  if (allButton) {
    todayDashboardMode = 'all';
    renderToday();
    window.setTimeout(() => el['all-profiles-heading']?.focus?.({ preventScroll: true }), 0);
    return;
  }
  const profileButton = event.target.closest('[data-today-profile-id]');
  if (!profileButton) return;
  openTodayProfile(profileButton.dataset.todayProfileId);
}

function handleAllProfilesDashboardClick(event) {
  const button = event.target.closest('[data-open-today-profile]');
  if (!button) return;
  openTodayProfile(button.dataset.openTodayProfile);
}

function openTodayProfile(profileId) {
  const profile = getProfileById(profileId);
  if (!profile || profile.archivedAt) return;
  todayDashboardMode = 'profile';
  if (!setActiveProfileId(profileId, { refresh: true })) {
    renderToday();
    return;
  }
  window.setTimeout(() => el['main-action-heading']?.focus?.({ preventScroll: true }), 0);
}

function renderAllProfilesDashboard(profiles = getAvailableProfiles()) {
  const summaries = profiles.map((profile) => getProfileTodaySummary(profile));
  const completed = summaries.filter((summary) => summary.status !== 'pending').length;
  el['all-profiles-progress'].textContent = `${completed} z ${summaries.length} zakończone`;
  el['all-profiles-progress'].dataset.complete = String(completed === summaries.length);
  el['all-profiles-list'].innerHTML = summaries.map(renderAllProfilesCard).join('');
}

function renderAllProfilesCard(summary) {
  const profile = summary.profile;
  const statusClass =
    summary.status === 'given' ? 'given' : summary.status === 'skipped' ? 'skipped' : 'pending';
  const statusText =
    summary.status === 'given'
      ? 'Podano'
      : summary.status === 'skipped'
        ? 'Pominięto'
        : 'Do podania';
  const mainText =
    summary.status === 'given'
      ? `Podano: ${capitalize(formatPlace(summary.todayEntry.side, summary.todayEntry.site))}`
      : summary.status === 'skipped'
        ? 'Dawka została pominięta'
        : summary.suggestion.side && summary.suggestion.site
          ? `Dzisiaj: ${capitalize(formatPlace(summary.suggestion.side, summary.suggestion.site))}`
          : 'Brak aktywnego miejsca wkłucia';
  const doseTime =
    summary.status === 'skipped'
      ? `Zapisano o ${escapeHtml(summary.todayEntry.time)}`
      : `${escapeHtml(summary.doseText)} · ${escapeHtml(summary.timeText)}`;
  const ampouleText = summary.ampoule.configured
    ? summary.status === 'skipped'
      ? `Ampułka ${summary.ampoule.number} · bez podania dzisiaj`
      : `Ampułka ${summary.ampoule.number} · ${summary.ampoule.completedDoseCount} z ${summary.ampoule.targetDoseCount}`
    : summary.ampoule.label;
  const remainingText = summary.ampoule.configured
    ? `Pozostało ${summary.ampoule.dosesLeft} ${plural(summary.ampoule.dosesLeft, 'podanie', 'podania', 'podań')}`
    : 'Uzupełnij ustawienia ampułki';

  return `
      <article class="all-profile-card all-profile-card--${statusClass}" data-profile-id="${escapeHtml(profile.id)}">
        <div class="all-profile-card__header">
          <span class="profile-avatar profile-avatar--large" data-profile-color="${escapeHtml(profile.color)}" aria-hidden="true">${escapeHtml(profile.icon)}</span>
          <div>
            <h3>${escapeHtml(profile.name)}</h3>
            <span class="status-badge status-badge--${summary.status === 'pending' ? 'neutral' : summary.status}">${statusText}</span>
          </div>
        </div>
        <div class="all-profile-card__main">
          <strong>${escapeHtml(mainText)}</strong>
          <span>${doseTime}</span>
        </div>
        <div class="all-profile-card__meta">
          <span>${escapeHtml(ampouleText)}</span>
          <span>${escapeHtml(remainingText)}</span>
        </div>
        <button class="button ${summary.status === 'pending' ? 'button--primary' : 'button--secondary'} button--small" type="button"
          data-open-today-profile="${escapeHtml(profile.id)}">
          ${summary.status === 'pending' ? 'Otwórz i przygotuj' : 'Zobacz szczegóły'}
        </button>
      </article>
    `;
}

function getProfileTodaySummary(profile, today = localDateISO()) {
  const entries = Array.isArray(profile?.entries) ? profile.entries : [];
  const todayEntry = entries.find((entry) => entry.date === today) || null;
  const status =
    todayEntry?.status === 'given'
      ? 'given'
      : todayEntry?.status === 'skipped'
        ? 'skipped'
        : 'pending';
  const suggestion = getSuggestedPlaceForProfile(profile, new Date());
  const dose = status === 'given' ? todayEntry.dose : profile.settings.defaultDose;
  const unit = status === 'given' ? todayEntry.unit : profile.settings.unit;
  const time = todayEntry?.time || profile.settings.defaultTime;
  return {
    profile,
    todayEntry,
    status,
    suggestion,
    doseText: `${formatDose(dose)} ${unit}`,
    timeText: time,
    ampoule: getProfileAmpouleDashboard(profile, todayEntry, today),
  };
}

function getProfileAmpouleDashboard(profile, todayEntry, today = localDateISO()) {
  const ampoules = Array.isArray(profile?.ampoules) ? profile.ampoules : [];
  const activeProfileAmpoule =
    ampoules.find(
      (ampoule) => ampoule.id === profile.activeAmpouleId && ampoule.status !== 'finished'
    ) || null;
  const todayAmpoule = todayEntry?.ampouleId
    ? ampoules.find((ampoule) => ampoule.id === todayEntry.ampouleId) || null
    : null;
  const displayAmpoule =
    todayEntry?.status === 'given' && todayAmpoule
      ? todayAmpoule
      : activeProfileAmpoule || todayAmpoule;
  const paused = ampoules.filter(
    (ampoule) =>
      ampoule.id !== profile.activeAmpouleId &&
      getProfileAmpouleRemainingDoseCount(profile, ampoule) > 0
  );
  if (!displayAmpoule) {
    return {
      configured: false,
      label: paused.length ? 'Wybierz odłożoną ampułkę' : 'Ampułka nie jest rozpoczęta',
      number: 0,
      doseNumber: 0,
      completedDoseCount: 0,
      dosesLeft: 0,
      currentRemaining: 0,
      remainingAfterToday: 0,
      todayIsLast: false,
      openDays: 0,
      maxOpenDays: Number(profile?.settings?.ampouleMaxOpenDays) || 0,
      targetDoseCount: normalizeAmpouleDoseCount(profile?.settings?.ampouleDoseCount),
      tooLong: false,
    };
  }

  const active = displayAmpoule;
  const doseMl = decimalToNumber(active.doseMl);
  const targetDoseCount = normalizeAmpouleDoseCount(active.targetDoseCount);
  const given = (Array.isArray(profile.entries) ? profile.entries : [])
    .filter((entry) => entry.ampouleId === active.id && entry.status === 'given')
    .sort((a, b) =>
      `${a.date}T${a.time || '00:00'}`.localeCompare(`${b.date}T${b.time || '00:00'}`)
    );
  const todayGivenIndex =
    todayEntry?.status === 'given' && todayEntry.ampouleId === active.id
      ? given.findIndex((entry) => entry.id === todayEntry.id)
      : -1;
  const doseNumber = todayGivenIndex >= 0 ? todayGivenIndex + 1 : 0;
  const completedDoseCount = given.length;
  const remainingNow = getProfileAmpouleRemainingMl(profile, active);
  const remainingAfterToday = remainingNow;
  const dosesLeft = Math.max(0, targetDoseCount - completedDoseCount);
  const openDays =
    active.startDate && isValidIsoDate(active.startDate)
      ? Math.max(
          1,
          Math.floor(
            (parseISODate(today).getTime() - parseISODate(active.startDate).getTime()) / 86400000
          ) + 1
        )
      : 0;
  const maxOpenDays = Number(profile?.settings?.ampouleMaxOpenDays) || 0;
  const todayIsLast =
    statusForAmpouleDashboard(todayEntry) === 'given' &&
    todayEntry.ampouleId === active.id &&
    given.length >= targetDoseCount;
  return {
    configured: doseMl > 0,
    label: doseMl > 0 ? `Ampułka ${active.number}` : 'Brak dawki ampułki w ml',
    number: active.number,
    doseNumber,
    completedDoseCount,
    targetDoseCount,
    dosesLeft,
    currentRemaining: remainingNow,
    remainingAfterToday,
    todayIsLast,
    openDays,
    maxOpenDays,
    tooLong: Boolean(maxOpenDays && openDays > maxOpenDays),
  };
}

function getProfileAmpouleRemainingDoseCount(profile, ampoule) {
  if (!ampoule) return 0;
  const given = (Array.isArray(profile?.entries) ? profile.entries : []).filter(
    (entry) => entry.ampouleId === ampoule.id && entry.status === 'given'
  ).length;
  return Math.max(0, normalizeAmpouleDoseCount(ampoule.targetDoseCount) - given);
}

function statusForAmpouleDashboard(entry) {
  return entry?.status === 'given' ? 'given' : entry?.status === 'skipped' ? 'skipped' : 'pending';
}

function getProfileAmpouleRemainingMl(profile, ampoule) {
  if (!ampoule) return 0;
  const fallbackDoseMl = decimalToNumber(ampoule.doseMl);
  const used = (Array.isArray(profile?.entries) ? profile.entries : [])
    .filter((entry) => entry.ampouleId === ampoule.id && entry.status === 'given')
    .reduce((sum, entry) => {
      return sum + getEntryAmpouleDoseMl(entry, fallbackDoseMl);
    }, 0);
  return Math.max(0, decimalToNumber(ampoule.volumeMl) - used);
}

function renderMainTodayMetrics({ todayEntry, suggestion, ampouleInfo }) {
  const profile = getActiveProfile();
  const status =
    todayEntry?.status === 'given'
      ? 'given'
      : todayEntry?.status === 'skipped'
        ? 'skipped'
        : 'pending';
  el['today-profile-avatar'].textContent = profile.icon;
  el['today-profile-avatar'].dataset.profileColor = profile.color;
  el['main-profile-name'].textContent = profile.name;
  el['main-action-eyebrow'].textContent = 'Aktualny profil';
  el['main-status-badge'].className =
    `status-badge status-badge--${status === 'pending' ? 'neutral' : status}`;
  el['main-status-badge'].textContent =
    status === 'given' ? 'Podano' : status === 'skipped' ? 'Pominięto' : 'Do podania';

  if (status === 'given') {
    el['main-place-value'].textContent = capitalize(formatPlace(todayEntry.side, todayEntry.site));
    el['main-dose-value'].textContent = `${formatDose(todayEntry.dose)} ${todayEntry.unit}`;
    el['main-time-value'].textContent = `godz. ${todayEntry.time}`;
  } else if (status === 'skipped') {
    el['main-place-value'].textContent = 'Dawka pominięta';
    el['main-dose-value'].textContent = '—';
    el['main-time-value'].textContent = `zapisano o ${todayEntry.time}`;
  } else {
    el['main-place-value'].textContent =
      quickDraft.side && quickDraft.site
        ? capitalize(formatPlace(quickDraft.side, quickDraft.site))
        : suggestion?.side && suggestion?.site
          ? capitalize(formatPlace(suggestion.side, suggestion.site))
        : 'Brak aktywnego miejsca';
    el['main-dose-value'].textContent =
      `${formatDose(quickDraft.dose || data.settings.defaultDose)} ${quickDraft.unit || data.settings.unit}`;
    el['main-time-value'].textContent = 'Godzina zostanie zapisana automatycznie';
  }

  if (ampouleInfo.configured) {
    el['main-ampoule-value'].textContent = `Nr ${ampouleInfo.ampouleNumber}`;
    el['main-dose-number-value'].textContent =
      `${ampouleInfo.completedDoseCount} z ${ampouleInfo.targetDoseCount}`;
    el['main-remaining-ml-value'].textContent = '';
    el['main-doses-left-value'].textContent =
      `Pozostało ${ampouleInfo.dosesLeft} ${plural(ampouleInfo.dosesLeft, 'podanie', 'podania', 'podań')}`;
    renderAmpouleProgress(ampouleInfo);
    el['main-ampoule-open-value'].textContent = '';
    el['main-ampoule-open-value'].classList.toggle(
      'text-danger',
      Boolean(ampouleInfo.maxOpenDays && ampouleInfo.openDays > ampouleInfo.maxOpenDays)
    );
  } else {
    const summary = ampouleSummary(ampouleInfo);
    el['main-ampoule-value'].textContent = 'Nie ustawiono';
    el['main-dose-number-value'].textContent = summary.short;
    el['main-remaining-ml-value'].textContent = 'Brak wyliczenia ml';
    el['main-doses-left-value'].textContent = 'Brak wyliczenia';
    el['main-ampoule-open-value'].textContent = 'Uzupełnij ustawienia ampułki';
    el['main-ampoule-open-value'].classList.remove('text-danger');
    renderAmpouleProgress(null);
  }
}

function renderAmpouleProgress(info) {
  if (!el['ampoule-progress']) return;
  if (!info?.configured) {
    el['ampoule-progress'].classList.add('is-unconfigured');
    el['ampoule-progress'].setAttribute('aria-valuemax', '10');
    el['ampoule-progress'].setAttribute('aria-valuenow', '0');
    el['ampoule-progress-label'].textContent = 'Skonfiguruj licznik podań';
    el['ampoule-progress-percent'].textContent = '—';
    el['ampoule-progress-caption'].textContent = 'Ustaw liczbę zastrzyków przypadających na jedną ampułkę.';
    el['ampoule-progress-fill'].style.setProperty('--ampoule-progress', '0%');
    el['ampoule-progress-marker'].style.setProperty('--ampoule-progress', '0%');
    return;
  }
  const target = normalizeAmpouleDoseCount(info.targetDoseCount);
  const count = Math.min(target, info.completedDoseCount);
  const percent = Math.max(0, Math.min(100, Math.round((count / target) * 100)));
  const initialized = el['ampoule-progress'].dataset.completedCount !== undefined;
  if (!initialized) el['ampoule-progress'].classList.add('is-initializing');
  el['ampoule-progress'].dataset.completedCount = String(count);
  el['ampoule-progress'].classList.remove('is-unconfigured');
  el['ampoule-progress'].classList.toggle('is-complete', count >= target);
  el['ampoule-progress'].setAttribute('aria-valuemax', String(target));
  el['ampoule-progress'].setAttribute('aria-valuenow', String(count));
  el['ampoule-progress-label'].textContent = `${count} z ${target}`;
  el['ampoule-progress-percent'].textContent = `${percent}%`;
  el['ampoule-progress-caption'].textContent =
    count >= target
      ? 'Ampułka została wykorzystana.'
      : `Pozostało ${target - count} ${plural(target - count, 'podanie', 'podania', 'podań')}.`;
  el['ampoule-progress-fill'].style.setProperty('--ampoule-progress', `${percent}%`);
  el['ampoule-progress-marker'].style.setProperty('--ampoule-progress', `${percent}%`);
  window.requestAnimationFrame(() => {
    el['ampoule-progress']?.classList.remove('is-initializing');
  });
}
function renderAll() {
  applyThemePreference();
  renderProfileControls();
  renderToday();
  renderMiniCalendar();
  renderRecent();
  renderCalendar();
  renderSelectedDay();
  renderHistory();
  renderSettings();
  updateNavigation();
}

function updateCurrentDateHeader() {
  el['current-date-label'].textContent = capitalize(
    new Intl.DateTimeFormat('pl-PL', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date())
  );
}

function renderToday() {
  renderTodayDashboard();
  const today = localDateISO();
  const todayEntry = getEntryForDate(today);
  const editingExisting = Boolean(
    quickDraft.id && data.entries.some((entry) => entry.id === quickDraft.id)
  );

  el['today-entry-date'].textContent =
    quickDraft.date === today ? 'Dzisiaj' : formatDateShort(quickDraft.date);
  el['today-dose'].textContent =
    quickDraft.status === 'skipped' ? '—' : `${formatDose(quickDraft.dose)} ${quickDraft.unit}`;
  el['today-time'].textContent = quickDraft.time;
  el['selected-place'].textContent =
    quickDraft.status === 'skipped'
      ? 'Dawka pominięta'
      : quickDraft.side && quickDraft.site
        ? formatPlace(quickDraft.side, quickDraft.site)
        : 'Nie wybrano';

  const ready =
    quickDraft.status === 'skipped' ||
    Boolean(quickDraft.side && quickDraft.site && normalizeDose(quickDraft.dose));
  el['save-button'].disabled = !ready;
  el['save-button'].innerHTML = editingExisting
    ? `${iconSvg('check')} Zapisz zmiany`
    : `${iconSvg('check')} Zapisz podanie`;
  el['save-help'].textContent = quickDraftSaveHelpMessage(ready);
  el['today-dose-decrease'].disabled = Boolean(todayEntry) || quickDraft.status === 'skipped';
  el['today-dose-increase'].disabled = Boolean(todayEntry) || quickDraft.status === 'skipped';

  if (todayEntry) {
    el['today-status-badge'].className = `status-badge status-badge--${todayEntry.status}`;
    el['today-status-badge'].textContent = todayEntry.status === 'given' ? 'Podano' : 'Pominięto';
    el['today-status-heading'].textContent =
      todayEntry.status === 'given'
        ? `Zapisano o ${todayEntry.time}`
        : 'Dawka oznaczona jako pominięta';
  } else {
    el['today-status-badge'].className = 'status-badge status-badge--neutral';
    el['today-status-badge'].textContent = 'Brak wpisu';
    el['today-status-heading'].textContent =
      ready && quickDraftTouched
        ? 'Propozycja gotowa — jeszcze nie zapisana'
        : ready
          ? 'Sprawdź i zapisz'
          : 'Uzupełnij wpis';
  }

  if (lastRecognizedText) {
    el['voice-result'].classList.remove('is-hidden');
    el['voice-result-text'].textContent = lastRecognizedText;
  } else {
    el['voice-result'].classList.add('is-hidden');
    el['voice-result-text'].textContent = '';
  }

  const latestGiven = getLatestGivenBefore(new Date());
  el['last-place'].textContent = latestGiven
    ? `${formatPlace(latestGiven.side, latestGiven.site)} · ${formatDateShort(latestGiven.date)}`
    : 'Brak wcześniejszych wpisów';

  const suggestion = getSuggestedPlace(new Date());
  el['suggested-place'].textContent =
    suggestion.side && suggestion.site
      ? capitalize(formatPlace(suggestion.side, suggestion.site))
      : 'Brak aktywnego miejsca';

  const ampouleInfo = getAmpouleInfo();
  renderMainRecommendation({ todayEntry, ready, suggestion, ampouleInfo, editingExisting });
  renderTodayReminder(todayEntry);
  renderTodayUndoAction();
}

let renderMainRecommendation = function renderMainRecommendation({
  todayEntry,
  suggestion,
  ampouleInfo,
}) {
  renderMainTodayMetrics({ todayEntry, suggestion, ampouleInfo });
  const hasSuggestion = Boolean(suggestion?.side && suggestion?.site);

  el['recommended-save-button'].classList.remove('is-hidden');
  el['recommended-save-button'].disabled = false;
  el['recommended-edit-button'].hidden = true;
  el['recommended-edit-button'].classList.add('is-hidden');
  el['recommended-skip-button'].classList.toggle('is-hidden', Boolean(todayEntry));
  el['recommended-manual-button'].classList.add('is-hidden');
  el['recommended-manual-button'].textContent = 'Ustaw ampułkę';
  el['ampoule-start-main-button'].classList.add('is-hidden');

  if (todayEntry?.status === 'given') {
    el['main-action-heading'].textContent = 'Dzisiejsze podanie zapisane';
    el['main-action-text'].textContent =
      `Zapisano o ${todayEntry.time}: ${formatDose(todayEntry.dose)} ${todayEntry.unit}, ${formatPlace(todayEntry.side, todayEntry.site)}.`;
    el['recommended-save-button'].classList.add('is-hidden');
    el['today-confirmation'].className = 'today-confirmation today-confirmation--given';
  } else if (todayEntry?.status === 'skipped') {
    el['main-action-heading'].textContent = 'Dzisiejsza dawka pominięta';
    el['main-action-text'].textContent =
      `Pominięcie zapisano o ${todayEntry.time}. Możesz poprawić wpis albo cofnąć ostatnią operację.`;
    el['recommended-save-button'].classList.add('is-hidden');
    el['today-confirmation'].className = 'today-confirmation today-confirmation--skipped';
  } else if (!hasSuggestion) {
    el['main-action-heading'].textContent = 'Brak aktywnych miejsc wkłucia';
    el['main-action-text'].textContent = suggestionExplanation(suggestion);
    el['recommended-save-button'].innerHTML = `${iconSvg('location')} Ustaw miejsca wkłucia`;
    el['today-confirmation'].className = 'today-confirmation today-confirmation--warning';
  } else {
    el['main-action-heading'].textContent = 'Dzisiejsze podanie';
    el['main-action-text'].textContent = 'Gotowe do zapisania.';
    el['recommended-save-button'].innerHTML = `${iconSvg('check')} Zapisz podanie`;
    el['today-confirmation'].className = 'today-confirmation today-confirmation--pending';
  }

  if (!ampouleInfo.configured && ampouleInfo.reason === 'start') {
    el['ampoule-start-main-button'].classList.remove('is-hidden');
    el['recommended-manual-button'].classList.remove('is-hidden');
    el['recommended-manual-button'].textContent = 'Ustaw inną datę';
  } else if (!ampouleInfo.configured && ampouleInfo.reason === 'dose') {
    el['recommended-manual-button'].classList.remove('is-hidden');
    el['recommended-manual-button'].textContent = 'Ustaw dawkę ampułki';
  } else if (!ampouleInfo.configured && ampouleInfo.reason === 'paused') {
    el['recommended-manual-button'].classList.remove('is-hidden');
    el['recommended-manual-button'].textContent = 'Wybierz odłożoną ampułkę';
  } else if (!ampouleInfo.configured && ampouleInfo.reason === 'finished') {
    el['recommended-manual-button'].classList.remove('is-hidden');
    el['recommended-manual-button'].textContent = 'Rozpocznij nową ampułkę';
  } else if (ampouleInfo.todayIsLast) {
    el['recommended-manual-button'].classList.remove('is-hidden');
    el['recommended-manual-button'].textContent = 'Ustawienia ampułki';
  }

  const ampouleMessage = ampouleSummary(ampouleInfo);
  el['ampoule-status'].textContent = ampouleMessage.short;
  el['ampoule-alert-title'].textContent = ampouleMessage.title;
  el['ampoule-alert-text'].textContent = ampouleMessage.text;
  el['ampoule-alert'].className = `ampoule-alert ampoule-alert--${ampouleMessage.level}`;
  el['ampoule-alert'].hidden = Boolean(ampouleInfo.configured && ampouleMessage.level === 'ok');
  el['today-confirmation'].hidden = true;
};

function adjustTodayDose(direction) {
  const todayEntry = getEntryForDate(localDateISO());
  if (todayEntry) {
    openEntryDialog(todayEntry.id, null, 'entry-dose');
    return;
  }
  const current = decimalToNumber(quickDraft.dose || data.settings.defaultDose);
  const next = Math.min(1000, Math.max(0.1, Math.round((current + direction * 0.1) * 100) / 100));
  quickDraft.dose = normalizeDose(String(next)) || data.settings.defaultDose;
  quickDraft.unit = quickDraft.unit || data.settings.unit;
  quickDraft.status = 'given';
  quickDraftTouched = true;
  renderToday();
  announce(`Dzisiejsza dawka: ${formatDose(quickDraft.dose)} ${quickDraft.unit}.`);
}

function renderTodayReminder(todayEntry) {
  const profile = getActiveProfile();
  if (!profile.settings.reminderEnabled) {
    el['today-reminder-title'].textContent = 'Wyłączone';
    el['today-reminder-text'].textContent =
      'Włącz przypomnienia, jeśli aplikacja ma informować o niezapisanej dawce.';
    return;
  }
  const target = getNextReminderTarget(profile);
  el['today-reminder-title'].textContent = formatTodayReminderTarget(target);
  el['today-reminder-text'].textContent = todayEntry
    ? 'Dzisiejszy wpis jest już zakończony. Pokazujemy termin następnego przypomnienia.'
    : 'Przypomnienie pojawi się, jeżeli do tego czasu dzisiejsza dawka nie zostanie zapisana.';
}

function formatTodayReminderTarget(target, now = new Date()) {
  const targetDate = localDateISO(target);
  const today = localDateISO(now);
  const tomorrowDate = new Date(now);
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const dayLabel =
    targetDate === today
      ? 'Dzisiaj'
      : targetDate === localDateISO(tomorrowDate)
        ? 'Jutro'
        : formatDateShort(targetDate);
  return `${dayLabel}, ${localTime(target)}`;
}

function quickDraftSaveHelpMessage(ready) {
  if (quickDraft.status === 'skipped')
    return 'Gotowe: zapisze pominięcie dawki bez dawki, strony i miejsca.';
  if (!normalizeDose(quickDraft.dose)) return 'Sprawdź dawkę, aby zapisać podanie.';
  if (!quickDraft.side || !quickDraft.site) return 'Wybierz miejsce wkłucia, aby zapisać podanie.';
  if (ready)
    return 'Gotowe do zapisu. Dawka i miejsce są widoczne także na górze ekranu.';
  return 'Uzupełnij dane, aby zapisać podanie.';
}

function renderMiniCalendar() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const first = new Date(year, month, 1);
  const offset = mondayIndex(first.getDay());
  const days = new Date(year, month + 1, 0).getDate();
  const entriesByDate = groupEntriesByDate();

  let html =
    '<div class="mini-calendar-head"><span>Pn</span><span>Wt</span><span>Śr</span><span>Cz</span><span>Pt</span><span>So</span><span>Nd</span></div><div class="mini-calendar-grid">';
  for (let i = 0; i < offset; i += 1) html += '<span class="mini-day is-outside"></span>';
  for (let day = 1; day <= days; day += 1) {
    const iso = datePartsToISO(year, month + 1, day);
    const entries = entriesByDate.get(iso) || [];
    const hasGiven = entries.some((entry) => entry.status === 'given');
    const hasSkipped = entries.some((entry) => entry.status === 'skipped');
    const classes = ['mini-day'];
    if (iso === localDateISO()) classes.push('is-today');
    if (hasGiven) classes.push('has-given');
    else if (hasSkipped) classes.push('has-skipped');
    html += `<span class="${classes.join(' ')}" title="${escapeHtml(formatDateLong(iso))}">${day}</span>`;
  }
  html += '</div>';
  el['mini-calendar'].innerHTML = html;
}

function renderRecent() {
  const entries = getEntriesSorted().slice(0, 5);
  if (!entries.length) {
    el['recent-list'].innerHTML =
      '<div class="empty-state"><strong>Brak wpisów</strong><span>Dodaj pierwsze podanie.</span></div>';
    return;
  }
  el['recent-list'].innerHTML = entries
    .map(
      (entry) => `
      <div class="recent-item">
        <span>${escapeHtml(formatDateShort(entry.date))}</span>
        <span>${entry.status === 'given' ? `${escapeHtml(formatDose(entry.dose))} ${escapeHtml(entry.unit)}` : '—'}</span>
        <strong>${entry.status === 'given' ? escapeHtml(formatPlace(entry.side, entry.site)) : 'Pominięto'}</strong>
      </div>
    `
    )
    .join('');
}
function renderCalendar() {
  calendarProfileScope = populateProfileScopeSelect(
    el['calendar-profile-filter'],
    calendarProfileScope,
    'Wszystkie profile'
  );
  const year = calendarCursor.getFullYear();
  const month = calendarCursor.getMonth();
  const monthPrefix = `${year}-${pad(month + 1)}`;
  const scopedProfiles = getProfilesForScope(calendarProfileScope);
  const scopedRecords = getScopedEntryRecords(calendarProfileScope);
  const monthRecords = scopedRecords.filter(({ entry }) => entry.date.startsWith(monthPrefix));
  const monthGiven = monthRecords.filter(({ entry }) => entry.status === 'given').length;
  const monthSkipped = monthRecords.length - monthGiven;

  el['calendar-month-label'].textContent = capitalize(
    new Intl.DateTimeFormat('pl-PL', { month: 'long', year: 'numeric' }).format(calendarCursor)
  );
  el['calendar-month-summary'].textContent = monthRecords.length
    ? `${monthGiven} podano · ${monthSkipped} pominięto`
    : 'Brak wpisów w tym miesiącu';
  el['calendar-scope-label'].textContent = `${profileScopeDescription(
    calendarProfileScope,
    monthRecords.length
  )} w tym miesiącu`;
  renderCalendarProfileLegend(scopedProfiles);

  const firstVisible = new Date(year, month, 1 - mondayIndex(new Date(year, month, 1).getDay()));
  const entriesByDate = groupScopedEntriesByDate(scopedRecords);
  let html = '';

  for (let index = 0; index < 42; index += 1) {
    const date = new Date(firstVisible);
    date.setDate(firstVisible.getDate() + index);
    const iso = localDateISO(date);
    const records = entriesByDate.get(iso) || [];
    const givenCount = records.filter(({ entry }) => entry.status === 'given').length;
    const skippedCount = records.length - givenCount;
    const classes = ['calendar-day'];
    if (date.getMonth() !== month) classes.push('is-outside');
    if (iso === selectedCalendarDate) classes.push('is-selected');
    if (iso === localDateISO()) classes.push('is-today');
    if (givenCount) classes.push('has-given');
    if (skippedCount) classes.push('has-skipped');
    if (givenCount && skippedCount) classes.push('has-mixed');

    const statusVisual =
      scopedProfiles.length === 1
        ? renderSingleProfileDayStatus(records[0]?.entry)
        : renderCalendarDayMarkers(records);
    const statusText = records.length
      ? `, podano: ${givenCount}, pominięto: ${skippedCount}`
      : ', brak wpisu';
    html += `
        <button class="${classes.join(' ')}" type="button" role="gridcell" data-date="${iso}" aria-label="${escapeHtml(formatDateLong(iso) + statusText)}" aria-selected="${iso === selectedCalendarDate}">
          <span class="day-number">${date.getDate()}</span>
          ${statusVisual}
        </button>
      `;
  }

  el['calendar-grid'].innerHTML = html;
  el['calendar-grid'].querySelectorAll('[data-date]').forEach((button) => {
    button.addEventListener('click', () => selectCalendarDate(button.dataset.date));
  });
}

function renderSingleProfileDayStatus(entry) {
  if (!entry) return '<span class="calendar-day-status calendar-day-status--empty" aria-hidden="true"></span>';
  const given = entry.status === 'given';
  return `<span class="calendar-day-status calendar-day-status--${entry.status}" aria-hidden="true">${iconSvg(
    given ? 'check' : 'minus'
  )}<span>${given ? 'Podano' : 'Pominięto'}</span></span>`;
}

function renderCalendarDayMarkers(records) {
  const markers = records
    .slice(0, 5)
    .map(
      ({ profile, entry }) =>
        `<i class="day-marker day-marker--${entry.status} profile-color-dot" data-profile-color="${escapeHtml(profile.color)}" title="${escapeHtml(profile.name)}: ${entry.status === 'given' ? 'podano' : 'pominięto'}" aria-hidden="true"></i>`
    )
    .join('');
  const more =
    records.length > 5
      ? `<span class="day-marker-more" aria-hidden="true">+${records.length - 5}</span>`
      : '';
  return `<span class="day-markers">${markers}${more}</span>`;
}

function renderCalendarProfileLegend(profiles) {
  el['calendar-profile-legend'].innerHTML =
    profiles.length > 1
      ? profiles
          .map(
            (profile) =>
              `<span><i class="day-marker day-marker--given profile-color-dot" data-profile-color="${escapeHtml(profile.color)}"></i>${escapeHtml(profile.icon)} ${escapeHtml(profile.name)}</span>`
          )
          .join('')
      : '';
  el['calendar-profile-legend'].classList.toggle('is-hidden', profiles.length <= 1);
}

function renderSelectedDay() {
  el['selected-day-label'].textContent = capitalize(formatDateLong(selectedCalendarDate));
  const records = getScopedEntryRecords(calendarProfileScope).filter(
    ({ entry }) => entry.date === selectedCalendarDate
  );
  const targetProfile = getCalendarEntryTargetProfile();
  const targetEntry =
    targetProfile?.entries.find((entry) => entry.date === selectedCalendarDate) || null;
  el['add-for-selected-day'].textContent = targetEntry
    ? `Edytuj: ${targetProfile.name}`
    : `Dodaj: ${targetProfile?.name || getActiveProfile().name}`;
  if (!records.length) {
    el['selected-day-entries'].innerHTML =
      '<div class="empty-state"><strong>Brak wpisu</strong><span>W tym dniu nie zapisano podania dla wybranego zakresu.</span></div>';
    return;
  }
  el['selected-day-entries'].innerHTML = records
    .map(
      ({ profile, entry }) => `
      <article class="day-entry-card day-entry-card--${entry.status}" data-profile-color="${escapeHtml(profile.color)}">
        <div class="day-entry-profile">
          <span class="profile-avatar profile-avatar--tab" data-profile-color="${escapeHtml(profile.color)}" aria-hidden="true">${escapeHtml(profile.icon)}</span>
          <strong>${escapeHtml(profile.name)}</strong>
          <span class="status-pill status-pill--${entry.status}">${entry.status === 'given' ? 'Podano' : 'Pominięto'}</span>
        </div>
        <strong>${entry.status === 'given' ? escapeHtml(capitalize(formatPlace(entry.side, entry.site))) : 'Dawka pominięta'}</strong>
        <div class="day-entry-card-meta">
          <span>${iconSvg('clock')}${escapeHtml(entry.time)}</span>
          <span>${entry.status === 'given' ? `${escapeHtml(formatDose(entry.dose))} ${escapeHtml(entry.unit)}` : 'bez dawki'}</span>
        </div>
        ${entry.note ? `<span class="day-entry-note">${escapeHtml(entry.note)}</span>` : ''}
        ${entry.correctedAt ? `<span class="correction-badge">${iconSvg('edit')} Poprawiono ${escapeHtml(formatDateTimeShort(entry.correctedAt))}</span>` : ''}
        <button class="text-button" type="button" data-edit-id="${entry.id}" data-entry-profile-id="${profile.id}">${iconSvg('edit')} Edytuj wpis</button>
      </article>
    `
    )
    .join('');
}
function renderHistory() {
  historyProfileScope = populateProfileScopeSelect(
    el['history-profile-filter'],
    historyProfileScope,
    'Wszystkie profile'
  );
  const filters = getHistoryFilters();
  const records = filterHistoryRecords(
    getScopedEntryRecords(historyProfileScope, { descending: true }),
    filters
  );
  const groups = groupHistoryRecordsByDate(records);

  el['history-scope-label'].textContent = profileScopeDescription(
    historyProfileScope,
    records.length
  );
  el['history-list'].innerHTML = groups
    .map(([date, dateRecords]) => renderHistoryDateGroup(date, dateRecords))
    .join('');
  el['history-empty'].classList.toggle('is-hidden', records.length > 0);
  el['history-list'].classList.toggle('is-hidden', records.length === 0);
  el['history-clear-filters'].classList.toggle('is-hidden', !historyFiltersAreActive(filters));
}

function getHistoryFilters() {
  return {
    profile: historyProfileScope,
    query: normalizeText(el['history-search']?.value || ''),
    status: el['status-filter']?.value || 'all',
    site: el['site-filter']?.value || 'all',
    correction: el['history-correction-filter']?.value || 'all',
  };
}

function historyFiltersAreActive(filters) {
  return Boolean(
    filters.profile !== 'all' ||
      filters.query ||
      filters.status !== 'all' ||
      filters.site !== 'all' ||
      filters.correction !== 'all'
  );
}

function filterHistoryRecords(records, filters) {
  return records.filter(({ profile, entry }) => {
    if (filters.status !== 'all' && entry.status !== filters.status) return false;
    if (filters.site !== 'all' && entry.site !== filters.site) return false;
    if (filters.correction === 'corrected' && !entry.correctedAt) return false;
    if (filters.correction === 'original' && entry.correctedAt) return false;
    if (!filters.query) return true;
    const haystack = normalizeText(
      [
        profile.name,
        entry.date,
        formatDateShort(entry.date),
        formatDateLong(entry.date),
        entry.time,
        entry.dose,
        entry.unit,
        entry.side,
        entry.site,
        formatPlace(entry.side, entry.site),
        entry.note,
        entry.status === 'given' ? 'podano zastrzyk podanie' : 'pominięto pominięcie',
        entry.correctedAt ? `poprawiono ${formatDateTimeShort(entry.correctedAt)}` : '',
      ]
        .filter(Boolean)
        .join(' ')
    );
    return haystack.includes(filters.query);
  });
}

function groupHistoryRecordsByDate(records) {
  const groups = new Map();
  records.forEach((record) => {
    if (!groups.has(record.entry.date)) groups.set(record.entry.date, []);
    groups.get(record.entry.date).push(record);
  });
  return [...groups.entries()];
}

function historyDateHeading(date) {
  if (date === localDateISO()) return `Dzisiaj · ${capitalize(formatDateLong(date))}`;
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (date === localDateISO(yesterday)) return `Wczoraj · ${capitalize(formatDateLong(date))}`;
  return capitalize(formatDateLong(date));
}

function renderHistoryDateGroup(date, records) {
  return `
    <section class="history-date-group" aria-labelledby="history-date-${date}">
      <div class="history-date-heading">
        <h2 id="history-date-${date}">${escapeHtml(historyDateHeading(date))}</h2>
        <span>${records.length} ${plural(records.length, 'wpis', 'wpisy', 'wpisów')}</span>
      </div>
      <div class="history-date-entries">
        ${records.map(renderHistoryEntryCard).join('')}
      </div>
    </section>
  `;
}

function renderHistoryEntryCard({ profile, entry }) {
  const given = entry.status === 'given';
  return `
    <article class="history-entry-card history-entry-card--${entry.status}">
      <div class="history-entry-header">
        <span class="history-profile-cell">
          <span class="profile-avatar profile-avatar--tab" data-profile-color="${escapeHtml(profile.color)}" aria-hidden="true">${escapeHtml(profile.icon)}</span>
          <strong>${escapeHtml(profile.name)}</strong>
        </span>
        <span class="history-entry-time">${iconSvg('clock')}${escapeHtml(entry.time)}</span>
        <span class="status-pill status-pill--${entry.status}">${given ? 'Podano' : 'Pominięto'}</span>
      </div>
      <div class="history-entry-content">
        <div class="history-entry-primary">
          <strong>${given ? `${escapeHtml(formatDose(entry.dose))} ${escapeHtml(entry.unit)}` : 'Dawka pominięta'}</strong>
          <span>${given ? `${iconSvg('location')}${escapeHtml(capitalize(formatPlace(entry.side, entry.site)))}` : 'Bez miejsca wkłucia'}</span>
        </div>
        ${entry.note ? `<p class="history-entry-note">${escapeHtml(entry.note)}</p>` : ''}
        ${entry.correctedAt ? `<span class="correction-badge" title="Wpis został zmieniony po pierwszym zapisaniu">${iconSvg('edit')} Poprawiono ${escapeHtml(formatDateTimeShort(entry.correctedAt))}</span>` : ''}
      </div>
      <div class="history-entry-actions">
        <button class="table-action" type="button" data-edit-id="${entry.id}" data-entry-profile-id="${profile.id}">${iconSvg('edit')} Edytuj</button>
        <button class="table-action table-action--danger" type="button" data-delete-id="${entry.id}" data-entry-profile-id="${profile.id}">${iconSvg('trash')} Usuń</button>
      </div>
    </article>
  `;
}

function renderSettings() {
  const activeProfile = getActiveProfile();
  const activeAmpoule = getActiveAmpoule();
  el['settings-profile-avatar'].textContent = activeProfile.icon;
  el['settings-profile-avatar'].dataset.profileColor = activeProfile.color;
  el['settings-profile-name'].textContent = activeProfile.name;
  el['settings-profile-note'].textContent =
    `Dawkowanie, ampułki i przypomnienia dotyczą profilu ${activeProfile.name}.`;
  renderProfileHealthDashboard();
  el['settings-dose'].value = data.settings.defaultDose;
  el['settings-unit'].value = data.settings.unit;
  el['settings-time'].value = data.settings.defaultTime;
  el['ampoule-start-date'].value = activeAmpoule?.startDate || data.settings.ampouleStartDate || '';
  el['ampoule-start-number'].value = activeAmpoule?.number || data.settings.ampouleStartNumber || 1;
  el['ampoule-volume'].value =
    activeAmpoule?.volumeMl || data.settings.ampouleVolumeMl || DEFAULT_AMPOULE_VOLUME_ML;
  el['ampoule-dose-ml'].value = data.settings.ampouleDoseMl || '';
  el['ampoule-dose-count'].value = data.settings.ampouleDoseCount || 10;
  el['ampoule-max-open-days'].value = data.settings.ampouleMaxOpenDays || '';
  renderAmpouleManagement();
  renderInjectionOrderSettings();
  el['voice-feedback-toggle'].checked = Boolean(data.settings.voiceFeedback);
  el['voice-confirm-toggle'].checked = Boolean(data.settings.voiceConfirm);
  el['reminder-enabled-toggle'].checked = Boolean(data.settings.reminderEnabled);
  el['reminder-time'].value = data.settings.reminderTime || '21:00';
  el['clear-data-button'].textContent = `Usuń wszystkie wpisy profilu ${activeProfile.name}`;
  renderReportConfiguration();
  renderAppearanceSettings();
  updatePermissionStatuses();
  renderSettingsNavigation();
}

function switchView(view, { updateHash = true, focus = true, smooth = true } = {}) {
  if (!['today', 'calendar', 'history', 'more'].includes(view)) return;
  const previousView = activeView;
  activeView = view;
  document.querySelectorAll('.view').forEach((section) => {
    const active = section.id === `view-${view}`;
    section.hidden = !active;
    section.classList.toggle('is-active', active);
  });
  updateNavigation();
  if (view === 'calendar') {
    renderCalendar();
    renderSelectedDay();
  }
  if (view === 'history') renderHistory();
  if (view === 'more') {
    if (previousView !== 'more') settingsDetailOpen = false;
    renderSettings();
  }
  if (updateHash && window.location.hash !== `#${view}`) history.replaceState(null, '', `#${view}`);
  if (focus)
    document
      .getElementById(`view-${view}`)
      ?.querySelector('h1, [tabindex]')
      ?.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });
}

function viewFromHash() {
  const value = window.location.hash.replace('#', '').trim();
  return ['today', 'calendar', 'history', 'more'].includes(value) ? value : 'today';
}

function updateNavigation() {
  document.querySelectorAll('[data-view]').forEach((button) => {
    const active = button.dataset.view === activeView;
    button.classList.toggle('is-active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
}

function openPlacePicker() {
  if (quickDraft.status === 'skipped') {
    quickDraft.status = 'given';
    quickDraft.dose = data.settings.defaultDose;
    quickDraft.unit = data.settings.unit;
  }
  renderPlacePickerOptions();
  if (!el['place-picker-dialog'].open) el['place-picker-dialog'].showModal();
}

function closePlacePicker() {
  if (el['place-picker-dialog'].open) el['place-picker-dialog'].close();
}

function renderPlacePickerOptions() {
  el['place-picker-options'].innerHTML = ROTATION.map(([side, site]) => {
    const active = quickDraft.side === side && quickDraft.site === site;
    return `
        <button class="place-option${active ? ' is-active' : ''}" type="button" data-side="${side}" data-site="${site}" aria-pressed="${active ? 'true' : 'false'}">
          <span>${escapeHtml(capitalize(side))}</span>
          <strong>${escapeHtml(capitalize(SITE_LABELS[site] || site))}</strong>
        </button>
      `;
  }).join('');
}

function handlePlacePickerSelection(event) {
  const button = event.target.closest('[data-side][data-site]');
  if (!button) return;
  const side = button.dataset.side;
  const site = button.dataset.site;
  if (!ALLOWED_SIDES.has(side) || !ALLOWED_SITES.has(site)) return;
  quickDraft.side = side;
  quickDraft.site = site;
  quickDraft.status = 'given';
  if (!quickDraft.unit) quickDraft.unit = data.settings.unit;
  if (!quickDraft.dose) quickDraft.dose = data.settings.defaultDose;
  quickDraftTouched = true;
  lastRecognizedText = `Wybrano: ${formatPlace(side, site)}`;
  closePlacePicker();
  renderToday();
  el['save-button'].focus({ preventScroll: true });
}

function openPlaceDetailsFromPicker() {
  closePlacePicker();
  openEntryDialog(quickDraft.id || null, quickDraft, 'entry-site');
}

function openEntryForDate(date, focusId = null) {
  const existing = getEntryForDate(date);
  if (existing) {
    showToast('Dla tego dnia istnieje już wpis. Otwieram go do edycji.');
    openEntryDialog(existing.id, null, focusId);
    return;
  }
  openEntryDialog(null, { date }, focusId);
}

function openOrEditSelectedDay() {
  const profile = getCalendarEntryTargetProfile();
  if (profile && profile.id !== data.activeProfileId && !activateProfileForEntryAction(profile.id))
    return;
  openEntryForDate(selectedCalendarDate);
}

function openEntryDialog(entryId = null, draftOverride = null, focusId = null) {
  const entry = entryId ? data.entries.find((item) => item.id === entryId) : null;
  const source = entry
    ? { ...entry, ...(draftOverride || {}) }
    : { ...createDefaultDraft({ time: data.settings.defaultTime }), ...(draftOverride || {}) };
  el['entry-dialog-title'].textContent = entry ? 'Edytuj wpis' : 'Dodaj wpis';
  el['entry-id'].value = source.id || '';
  el['entry-date'].value = source.date || localDateISO();
  el['entry-time'].value = source.time || localTime();
  el['entry-dose'].value = source.dose || data.settings.defaultDose;
  el['entry-unit'].value = source.unit || data.settings.unit;
  el['entry-side'].value = source.side || '';
  el['entry-site'].value = source.site || '';
  el['entry-status'].value = source.status || 'given';
  el['entry-note'].value = source.note || '';
  el['delete-entry-button'].classList.toggle('is-hidden', !entry);
  updateEntryRequirements();
  el['entry-dialog'].showModal();
  window.setTimeout(() => document.getElementById(focusId || 'entry-date')?.focus(), 50);
}

function closeEntryDialog() {
  if (el['entry-dialog'].open) el['entry-dialog'].close();
}

function updateEntryRequirements() {
  const given = el['entry-status'].value === 'given';
  el['entry-side'].required = given;
  el['entry-site'].required = given;
  el['entry-dose'].required = given;
  [el['entry-dose'], el['entry-unit'], el['entry-side'], el['entry-site']].forEach((field) => {
    field.disabled = !given;
    field.closest('.form-field--given-only')?.classList.toggle('is-hidden', !given);
  });
}
function handleEntrySubmit(event) {
  event.preventDefault();
  const existingById = data.entries.find((item) => item.id === el['entry-id'].value) || null;
  const status = el['entry-status'].value;
  const entryId = existingById?.id || createId();
  const entry = sanitizeEntry({
    id: entryId,
    date: el['entry-date'].value,
    time: el['entry-time'].value,
    dose: status === 'given' ? el['entry-dose'].value : '',
    unit: status === 'given' ? el['entry-unit'].value : '',
    side: status === 'given' ? el['entry-side'].value : '',
    site: status === 'given' ? el['entry-site'].value : '',
    status,
    note: el['entry-note'].value,
    correctedAt: existingById ? new Date().toISOString() : '',
    createdAt: existingById?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  if (!entry) {
    showToast(
      status === 'given'
        ? 'Uzupełnij prawidłową datę, godzinę, dawkę, stronę i miejsce wkłucia.'
        : 'Uzupełnij prawidłową datę i godzinę.',
      'error'
    );
    return;
  }

  const conflictingEntry = getEntryForDate(entry.date, entry.id);
  if (conflictingEntry) {
    showToast(
      'Dla tej daty istnieje już wpis. Aplikacja pozwala tylko na jeden wpis dziennie.',
      'error'
    );
    return;
  }

  const undoOperation = captureEntryUndoOperation(entry.id, existingById);
  let ampouleId = existingById?.ampouleId || '';
  if (!ampouleId && status === 'given') {
    const resolvedAmpouleId = ensureActiveAmpouleForDate(entry.date);
    if (resolvedAmpouleId === null) {
      showToast('Najpierw wybierz odłożoną ampułkę albo rozpocznij nową.', 'error', 6500);
      closeEntryDialog();
      openAmpouleSettings();
      return;
    }
    ampouleId = resolvedAmpouleId;
  } else if (!ampouleId && status === 'skipped') {
    ampouleId = getActiveAmpoule()?.id || '';
  }
  entry.ampouleId = ampouleId;
  entry.ampouleDoseMl = getEntryAmpouleDoseSnapshot(entry, ampouleId, existingById);
  finalizeEntryUndoOperation(undoOperation, null);
  if (entry.status === 'given') {
    const capacity = getAmpouleCapacityForEntry(entry, ampouleId, existingById);
    if (!capacity.sufficient) {
      applyEntryUndoOperation(undoOperation, {
        persist: false,
        announce: false,
        requireCurrentMatch: false,
        forceRemoveCreatedAmpoules: true,
      });
      showInsufficientAmpouleError(capacity, existingById);
      closeEntryDialog();
      openAmpouleSettings();
      return;
    }
  }

  const existingIndex = data.entries.findIndex((item) => item.id === entry.id);
  if (existingIndex >= 0) data.entries[existingIndex] = entry;
  else data.entries.push(entry);
  reconcileAmpouleStatuses();
  finalizeEntryUndoOperation(undoOperation, entry);
  if (!persistData()) {
    applyEntryUndoOperation(undoOperation, {
      persist: false,
      announce: false,
      requireCurrentMatch: false,
      forceRemoveCreatedAmpoules: true,
    });
    return;
  }
  closeEntryDialog();
  selectedCalendarDate = entry.date;
  calendarCursor = startOfMonth(parseISODate(entry.date));
  resetQuickDraftForToday();
  renderAll();
  const message = existingIndex >= 0 ? 'Wpis został poprawiony.' : 'Wpis został zapisany.';
  showEntryUndo(message, undoOperation);
  speakIfEnabled(message);
}

function captureEntryUndoOperation(entryId, previousEntry = null) {
  const profile = getActiveProfile();
  return {
    profileId: profile.id,
    entryId,
    previousEntry: previousEntry ? structuredCloneSafe(previousEntry) : null,
    previousActiveAmpouleId: profile.activeAmpouleId || '',
    ampouleIdsBefore: profile.ampoules.map((ampoule) => ampoule.id),
    createdAmpoules: [],
    afterEntryUpdatedAt: '',
  };
}

function finalizeEntryUndoOperation(operation, entry) {
  const profile = data.profiles.find((item) => item.id === operation.profileId);
  if (!profile) return operation;
  const previousIds = new Set(operation.ampouleIdsBefore);
  operation.createdAmpoules = profile.ampoules
    .filter((ampoule) => !previousIds.has(ampoule.id))
    .map((ampoule) => structuredCloneSafe(ampoule));
  operation.afterEntryUpdatedAt = entry?.updatedAt || '';
  return operation;
}

function getUndoProfileAmpouleRemainingMl(profile, ampouleId) {
  const ampoule = profile.ampoules.find((item) => item.id === ampouleId);
  if (!ampoule) return 0;
  const fallbackDoseMl = decimalToNumber(ampoule.doseMl);
  const used = profile.entries
    .filter((entry) => entry.status === 'given' && entry.ampouleId === ampouleId)
    .reduce((sum, entry) => sum + getEntryAmpouleDoseMl(entry, fallbackDoseMl), 0);
  return Math.max(0, decimalToNumber(ampoule.volumeMl) - used);
}

function reconcileUndoProfileAmpouleStatuses(profile) {
  profile.ampoules.forEach((ampoule) => {
    if (getUndoProfileAmpouleRemainingMl(profile, ampoule.id) <= 0.000001) {
      ampoule.status = 'finished';
      if (profile.activeAmpouleId === ampoule.id) profile.activeAmpouleId = '';
    } else if (profile.activeAmpouleId === ampoule.id) {
      ampoule.status = 'active';
    } else if (ampoule.status === 'active' || ampoule.status === 'finished') {
      ampoule.status = 'paused';
    }
  });
}

function createdAmpouleWasNotChanged(current, snapshot) {
  return Boolean(
    current &&
    snapshot &&
    current.id === snapshot.id &&
    current.number === snapshot.number &&
    current.startDate === snapshot.startDate &&
    current.volumeMl === snapshot.volumeMl &&
    current.doseMl === snapshot.doseMl &&
    current.createdAt === snapshot.createdAt &&
    current.updatedAt === snapshot.updatedAt
  );
}

function applyEntryUndoOperation(
  operation,
  {
    persist = true,
    announce = true,
    requireCurrentMatch = true,
    forceRemoveCreatedAmpoules = false,
  } = {}
) {
  if (!operation?.profileId || !operation.entryId) return false;
  const profileIndex = data.profiles.findIndex((profile) => profile.id === operation.profileId);
  if (profileIndex < 0) return false;
  const profile = data.profiles[profileIndex];
  const profileBeforeUndo = structuredCloneSafe(profile);
  const currentIndex = profile.entries.findIndex((entry) => entry.id === operation.entryId);
  const currentEntry = currentIndex >= 0 ? profile.entries[currentIndex] : null;
  const currentMatchesOperation = operation.afterEntryUpdatedAt
    ? currentEntry?.updatedAt === operation.afterEntryUpdatedAt
    : !currentEntry;
  if (requireCurrentMatch && !currentMatchesOperation) {
    if (announce)
      showToast('Nie można cofnąć, ponieważ ten wpis został już później zmieniony.', 'error', 6500);
    return false;
  }

  if (operation.previousEntry) {
    if (currentIndex >= 0)
      profile.entries[currentIndex] = structuredCloneSafe(operation.previousEntry);
    else profile.entries.push(structuredCloneSafe(operation.previousEntry));
  } else if (currentIndex >= 0) {
    profile.entries.splice(currentIndex, 1);
  }

  const removedIds = new Set();
  for (const snapshot of operation.createdAmpoules || []) {
    const currentAmpoule = profile.ampoules.find((ampoule) => ampoule.id === snapshot.id);
    const stillUsed = profile.entries.some((entry) => entry.ampouleId === snapshot.id);
    if (
      !stillUsed &&
      currentAmpoule &&
      (forceRemoveCreatedAmpoules || createdAmpouleWasNotChanged(currentAmpoule, snapshot))
    ) {
      profile.ampoules = profile.ampoules.filter((ampoule) => ampoule.id !== snapshot.id);
      removedIds.add(snapshot.id);
    }
  }

  if (!profile.activeAmpouleId || removedIds.has(profile.activeAmpouleId)) {
    const previous = profile.ampoules.find(
      (ampoule) => ampoule.id === operation.previousActiveAmpouleId
    );
    if (previous && getUndoProfileAmpouleRemainingMl(profile, previous.id) > 0.000001) {
      profile.activeAmpouleId = previous.id;
    } else if (removedIds.has(profile.activeAmpouleId)) {
      profile.activeAmpouleId = '';
    }
  }
  reconcileUndoProfileAmpouleStatuses(profile);

  if (persist && !persistData()) {
    data.profiles[profileIndex] = profileBeforeUndo;
    return false;
  }
  if (lastEntryUndoOperation === operation) lastEntryUndoOperation = null;
  dismissEntryUndoToasts();
  if (data.activeProfileId === operation.profileId) resetQuickDraftForToday();
  if (persist) renderAll();
  if (announce) showToast('Cofnięto ostatnią zmianę wpisu.', 'success');
  return true;
}

function showEntryUndo(message, operation) {
  dismissEntryUndoToasts();
  lastEntryUndoOperation = operation;
  renderTodayUndoAction();
  showActionToast(message, 'Cofnij', () => applyEntryUndoOperation(operation), 'success', 9000);
}

function dismissEntryUndoToasts() {
  el['toast-region']
    ?.querySelectorAll('.toast--action')
    .forEach((toast) => toast.remove());
}

function renderTodayUndoAction() {
  if (!el['today-undo-button']) return;
  const operation = lastEntryUndoOperation;
  const profile = operation
    ? data.profiles.find((item) => item.id === operation.profileId)
    : null;
  const currentEntry = profile?.entries.find((entry) => entry.id === operation?.entryId) || null;
  const stillCurrent = operation?.afterEntryUpdatedAt
    ? currentEntry?.updatedAt === operation.afterEntryUpdatedAt
    : Boolean(operation && !currentEntry);
  const visible = Boolean(
    operation && operation.profileId === data.activeProfileId && stillCurrent
  );
  if (operation?.profileId === data.activeProfileId && !stillCurrent) lastEntryUndoOperation = null;
  el['today-undo-button'].classList.toggle('is-hidden', !visible);
  el['today-undo-button'].disabled = !visible;
}

function undoLastEntryOperation() {
  if (!lastEntryUndoOperation) {
    showToast('Nie ma operacji, którą można cofnąć.', 'error');
    renderTodayUndoAction();
    return;
  }
  const operation = lastEntryUndoOperation;
  if (!applyEntryUndoOperation(operation)) renderTodayUndoAction();
}

function getEntryAmpouleDoseSnapshot(entryLike, ampouleId, existingEntry = null) {
  if (entryLike?.status !== 'given') return '';
  if (entryLike.unit === 'ml') return normalizePositiveDecimal(entryLike.dose);
  const historical = normalizePositiveDecimal(existingEntry?.ampouleDoseMl);
  if (historical) return historical;
  const ampoule = ampouleId ? getAmpouleById(ampouleId) : null;
  return (
    normalizePositiveDecimal(ampoule?.doseMl) ||
    normalizePositiveDecimal(getConfiguredAmpouleDoseMl())
  );
}

function getAmpouleCapacityForEntry(entryLike, ampouleId, existingEntry = null) {
  const ampoule = ampouleId ? getAmpouleById(ampouleId) : null;
  const requiredMl = decimalToNumber(
    getEntryAmpouleDoseSnapshot(entryLike, ampouleId, existingEntry)
  );
  if (!ampoule || entryLike?.status !== 'given' || requiredMl <= 0) {
    return { ampoule, requiredMl, availableMl: 0, sufficient: false };
  }
  let availableMl = getAmpouleRemainingMl(ampoule.id);
  if (existingEntry?.status === 'given' && existingEntry.ampouleId === ampoule.id) {
    availableMl += getEntryAmpouleDoseMl(existingEntry, decimalToNumber(ampoule.doseMl));
  }
  return {
    ampoule,
    requiredMl,
    availableMl,
    sufficient: requiredMl <= availableMl + 0.000001,
  };
}

function showInsufficientAmpouleError(capacity, existingEntry = null) {
  const ampouleNumber = capacity.ampoule?.number || '?';
  const action = existingEntry
    ? 'Zmniejsz zużycie tej dawki albo popraw dane przypisanej ampułki.'
    : 'Odłóż obecną ampułkę i rozpocznij nową przed zapisaniem zastrzyku.';
  showToast(
    `Ampułka ${ampouleNumber} ma tylko ${formatMl(capacity.availableMl)} ml, a podanie wymaga ${formatMl(capacity.requiredMl)} ml. ${action}`,
    'error',
    9000
  );
}

function confirmRecommendedInjection() {
  const today = localDateISO();
  const existing = getEntryForDate(today);
  if (existing) {
    openEntryDialog(existing.id);
    return;
  }
  const preparedDraft =
    quickDraft.date === today && quickDraft.status === 'given'
      ? quickDraft
      : createInitialQuickDraft();
  const suggestion =
    preparedDraft.side && preparedDraft.site
      ? { side: preparedDraft.side, site: preparedDraft.site }
      : getSuggestedPlace(new Date());
  if (!suggestion.side || !suggestion.site) {
    showToast('Najpierw włącz co najmniej jedno miejsce wkłucia.', 'error', 6500);
    openSettingsSection('injection-order');
    return;
  }
  const dose = normalizeDose(preparedDraft.dose || data.settings.defaultDose);
  if (!dose) {
    showToast('Najpierw ustaw prawidłową dawkę domyślną.', 'error');
    openSettingsSection('treatment');
    return;
  }

  const entryId = createId();
  const undoOperation = captureEntryUndoOperation(entryId, null);
  const ampouleId = ensureActiveAmpouleForDate(today);
  if (ampouleId === null) {
    showToast('Wybierz odłożoną ampułkę albo rozpocznij nową.', 'error', 6500);
    openAmpouleSettings();
    return;
  }
  if (!ampouleId) {
    showToast('Ustaw pojemność i zużycie ampułki w ml, aby potwierdzić podanie.', 'error', 6500);
    openAmpouleSettings();
    return;
  }
  finalizeEntryUndoOperation(undoOperation, null);

  const entry = sanitizeEntry({
    id: entryId,
    date: today,
    time: localTime(),
    dose,
    unit: preparedDraft.unit || data.settings.unit,
    side: suggestion.side,
    site: suggestion.site,
    status: 'given',
    note: '',
    ampouleId,
    ampouleDoseMl: getEntryAmpouleDoseSnapshot(
      { status: 'given', unit: preparedDraft.unit || data.settings.unit, dose },
      ampouleId
    ),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  if (!entry) {
    applyEntryUndoOperation(undoOperation, {
      persist: false,
      announce: false,
      requireCurrentMatch: false,
      forceRemoveCreatedAmpoules: true,
    });
    showToast('Nie udało się przygotować dzisiejszego wpisu.', 'error');
    return;
  }
  const capacity = getAmpouleCapacityForEntry(entry, ampouleId);
  if (!capacity.sufficient) {
    applyEntryUndoOperation(undoOperation, {
      persist: false,
      announce: false,
      requireCurrentMatch: false,
      forceRemoveCreatedAmpoules: true,
    });
    showInsufficientAmpouleError(capacity);
    openAmpouleSettings();
    return;
  }

  data.entries.push(entry);
  reconcileAmpouleStatuses();
  finalizeEntryUndoOperation(undoOperation, entry);
  if (!persistData()) {
    applyEntryUndoOperation(undoOperation, {
      persist: false,
      announce: false,
      requireCurrentMatch: false,
      forceRemoveCreatedAmpoules: true,
    });
    return;
  }
  selectedCalendarDate = today;
  calendarCursor = startOfMonth(parseISODate(today));
  resetQuickDraftForToday();
  renderAll();
  const message = `Podano: ${formatPlace(entry.side, entry.site)}, ${formatDose(entry.dose)} ${entry.unit}.`;
  showEntryUndo(message, undoOperation);
  speakIfEnabled(message);
}

function openRecommendedEntryEditor() {
  const today = localDateISO();
  const existing = getEntryForDate(today);
  if (existing) {
    openEntryDialog(existing.id, null, 'entry-note');
    return;
  }
  const suggestion = getSuggestedPlace(new Date());
  if (!suggestion.side || !suggestion.site) {
    showToast('Brak aktywnego miejsca w kolejności.', 'error');
    openSettingsSection('injection-order');
    return;
  }
  openEntryDialog(
    null,
    createDefaultDraft({
      date: today,
      time: data.settings.defaultTime,
      dose: data.settings.defaultDose,
      unit: data.settings.unit,
      side: suggestion.side,
      site: suggestion.site,
      status: 'given',
    }),
    'entry-note'
  );
}

function confirmSkippedToday() {
  const today = localDateISO();
  const existing = getEntryForDate(today);
  const entryId = existing?.id || createId();
  const undoOperation = captureEntryUndoOperation(entryId, existing);
  const entry = sanitizeEntry({
    id: entryId,
    date: today,
    time: localTime(),
    status: 'skipped',
    note: existing?.note || '',
    ampouleId: existing?.ampouleId || getActiveAmpoule()?.id || '',
    ampouleDoseMl: '',
    correctedAt: existing ? new Date().toISOString() : '',
    createdAt: existing?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  if (!entry) return;
  const index = existing ? data.entries.findIndex((item) => item.id === existing.id) : -1;
  if (index >= 0) data.entries[index] = entry;
  else data.entries.push(entry);
  reconcileAmpouleStatuses();
  finalizeEntryUndoOperation(undoOperation, entry);
  if (!persistData()) {
    applyEntryUndoOperation(undoOperation, {
      persist: false,
      announce: false,
      requireCurrentMatch: false,
      forceRemoveCreatedAmpoules: true,
    });
    return;
  }
  resetQuickDraftForToday();
  renderAll();
  showEntryUndo(
    existing
      ? 'Dzisiejszy wpis zmieniono na pominięcie.'
      : 'Dzisiejszą dawkę oznaczono jako pominiętą.',
    undoOperation
  );
}

function openAmpouleSettings() {
  const active = getActiveAmpoule();
  const used = active ? getAmpouleUsedDoseCount(active.id) : 0;
  el['ampoule-quick-number'].value = active?.number || nextAmpouleNumber(Boolean(data.ampoules.length));
  el['ampoule-quick-date'].value = active?.startDate || localDateISO();
  el['ampoule-quick-dose-count'].value = active?.targetDoseCount || data.settings.ampouleDoseCount || 10;
  el['ampoule-quick-max-days'].value = data.settings.ampouleMaxOpenDays || '';
  el['ampoule-quick-summary'].textContent = active
    ? `Ampułka ${active.number} · wykorzystano ${used} z ${normalizeAmpouleDoseCount(active.targetDoseCount)}`
    : 'Rozpocznij pierwszą ampułkę';
  el['ampoule-quick-warning'].textContent = active && used
    ? `Liczba docelowa nie może być mniejsza niż ${used}, ponieważ tyle podań jest już zapisanych.`
    : '';
  el['ampoule-quick-new-button'].hidden = !active;
  if (!el['ampoule-quick-dialog'].open) el['ampoule-quick-dialog'].showModal();
  window.setTimeout(() => el['ampoule-quick-dose-count'].focus({ preventScroll: true }), 30);
}

function closeQuickAmpouleDialog() {
  if (!el['ampoule-quick-dialog']?.open) return;
  el['ampoule-quick-dialog'].close();
}

function readQuickAmpouleValues() {
  const date = el['ampoule-quick-date'].value;
  const count = normalizeAmpouleDoseCount(el['ampoule-quick-dose-count'].value, 0);
  const maxDays = normalizeOptionalDayLimit(el['ampoule-quick-max-days'].value);
  if (!isValidIsoDate(date)) {
    showToast('Podaj prawidłową datę rozpoczęcia ampułki.', 'error');
    return null;
  }
  if (!count) {
    showToast('Podaj liczbę zastrzyków od 1 do 999.', 'error');
    return null;
  }
  if (el['ampoule-quick-max-days'].value.trim() && !maxDays) {
    showToast('Limit otwarcia musi wynosić od 1 do 365 dni.', 'error');
    return null;
  }
  return {
    number: normalizeAmpouleNumber(el['ampoule-quick-number'].value),
    date,
    count,
    maxDays,
  };
}

function applyQuickAmpouleValues(values, { forceNew = false } = {}) {
  if (!values) return false;
  let active = getActiveAmpoule();
  if (active && !forceNew && values.count < getAmpouleUsedDoseCount(active.id)) {
    showToast('Licznik nie może być mniejszy niż liczba zapisanych podań.', 'error');
    return false;
  }
  data.settings.ampouleStartDate = values.date;
  data.settings.ampouleStartNumber = values.number;
  data.settings.ampouleDoseCount = values.count;
  data.settings.ampouleMaxOpenDays = values.maxDays;
  const volumeMl = decimalToNumber(data.settings.ampouleVolumeMl) || 10;
  const doseMl = decimalToNumber(data.settings.ampouleDoseMl) || volumeMl / values.count;

  if (forceNew && active) {
    active.status = getAmpouleRemainingDoseCount(active.id) > 0 ? 'paused' : 'finished';
    active = null;
  }
  if (!active) {
    active = createAmpouleRecord({
      number: values.number,
      startDate: values.date,
      volumeMl,
      doseMl,
      targetDoseCount: values.count,
      status: 'active',
    });
    data.ampoules.push(active);
    data.activeAmpouleId = active.id;
  } else {
    active.number = values.number;
    active.startDate = values.date;
    active.targetDoseCount = values.count;
    active.updatedAt = new Date().toISOString();
  }
  reconcileAmpouleStatuses();
  if (!persistData()) return false;
  closeQuickAmpouleDialog();
  renderAll();
  if (forceNew) openSettingsSection('ampoules', { focus: false });
  showToast(`Ampułka ${active.number}: ustawiono ${values.count} ${plural(values.count, 'podanie', 'podania', 'podań')}.`, 'success');
  return true;
}

function saveQuickAmpouleSettings(event) {
  event.preventDefault();
  return applyQuickAmpouleValues(readQuickAmpouleValues());
}

function startNewAmpouleFromQuickDialog() {
  const values = readQuickAmpouleValues();
  if (!values) return;
  values.number = nextAmpouleNumber(true);
  values.date = localDateISO();
  applyQuickAmpouleValues(values, { forceNew: true });
}

function setAmpouleStartToday() {
  const active = getActiveAmpoule();
  if (active) {
    showToast(
      `Ampułka ${active.number} jest już aktywna. Aby rozpocząć kolejną, użyj przycisku „Odłóż aktywną i rozpocznij nową”.`,
      'error',
      7000
    );
    return;
  }

  const today = localDateISO();
  data.settings.ampouleStartDate = today;
  if (el['ampoule-start-date']) el['ampoule-start-date'].value = today;

  if (!active) {
    const doseMl = getConfiguredAmpouleDoseMl();
    const volumeMl = decimalToNumber(data.settings.ampouleVolumeMl);
    if (doseMl && volumeMl) {
      const ampoule = createAmpouleRecord({
        number: data.ampoules.length ? nextAmpouleNumber(true) : data.settings.ampouleStartNumber,
        startDate: today,
        volumeMl,
        doseMl,
        targetDoseCount: data.settings.ampouleDoseCount,
        status: 'active',
      });
      data.ampoules.push(ampoule);
      data.activeAmpouleId = ampoule.id;
    }
  } else if (!getEntriesForAmpoule(active.id).some((entry) => entry.status === 'given')) {
    active.startDate = today;
    active.updatedAt = new Date().toISOString();
  }

  if (!persistData()) return;
  renderAll();
  showToast('Ustawiono dzisiejszą datę rozpoczęcia ampułki.', 'success');
}

function readAmpouleFormValues() {
  const volumeMl =
    normalizePositiveDecimal(el['ampoule-volume'].value) || DEFAULT_AMPOULE_VOLUME_ML;
  const targetDoseCount = normalizeAmpouleDoseCount(el['ampoule-dose-count'].value);
  const formUnit = ALLOWED_UNITS.has(el['settings-unit'].value)
    ? el['settings-unit'].value
    : data.settings.unit;
  const explicitDoseMl =
    formUnit === 'ml'
      ? normalizePositiveDecimal(el['settings-dose'].value)
      : normalizeOptionalPositiveDecimal(el['ampoule-dose-ml'].value);
  const doseMl = explicitDoseMl || decimalToNumber(volumeMl) / targetDoseCount;
  return {
    volumeMl,
    doseMl,
    startDate: el['ampoule-start-date'].value || localDateISO(),
    number: normalizeAmpouleNumber(el['ampoule-start-number'].value),
    targetDoseCount,
  };
}

function startNewAmpoule() {
  const values = readAmpouleFormValues();
  if (!values.doseMl) {
    showToast('Najpierw ustaw zużycie na jedno podanie w ml.', 'error');
    return;
  }

  const active = getActiveAmpoule();
  const hadActiveAmpoule = Boolean(active);
  if (active && getAmpouleRemainingDoseCount(active.id) > 0) active.status = 'paused';
  else if (active) active.status = 'finished';

  const ampoule = createAmpouleRecord({
    number: nextAmpouleNumber(true),
    startDate: localDateISO(),
    volumeMl: values.volumeMl,
    doseMl: values.doseMl,
    targetDoseCount: values.targetDoseCount,
    status: 'active',
  });
  data.ampoules.push(ampoule);
  data.activeAmpouleId = ampoule.id;
  data.settings.ampouleStartDate = ampoule.startDate;
  data.settings.ampouleStartNumber = ampoule.number;
  data.settings.ampouleVolumeMl = ampoule.volumeMl;
  data.settings.ampouleDoseMl = data.settings.unit === 'ml' ? '' : ampoule.doseMl;
  data.settings.ampouleDoseCount = ampoule.targetDoseCount;
  if (!persistData()) return;
  renderAll();
  openSettingsSection('ampoules', { focus: false });
  showToast(
    hadActiveAmpoule
      ? `Rozpoczęto ampułkę ${ampoule.number}. Poprzednia ampułka została odłożona i możesz ją później wznowić z listy odłożonych.`
      : `Rozpoczęto ampułkę ${ampoule.number}.`,
    'success'
  );
}

function handleAmpouleListAction(event) {
  const button = event.target.closest('[data-resume-ampoule-id]');
  if (!button) return;
  resumeAmpoule(button.dataset.resumeAmpouleId);
}

function resumeAmpoule(ampouleId) {
  const target = getAmpouleById(ampouleId);
  if (!target || getAmpouleRemainingDoseCount(target.id) <= 0) {
    showToast('Tej ampułki nie można wznowić, ponieważ jest już zużyta.', 'error');
    return;
  }
  const active = getActiveAmpoule();
  if (active && active.id !== target.id)
    active.status = getAmpouleRemainingDoseCount(active.id) > 0 ? 'paused' : 'finished';
  target.status = 'active';
  target.updatedAt = new Date().toISOString();
  data.activeAmpouleId = target.id;
  data.settings.ampouleStartDate = target.startDate;
  data.settings.ampouleStartNumber = target.number;
  data.settings.ampouleVolumeMl = target.volumeMl;
  data.settings.ampouleDoseMl = data.settings.unit === 'ml' ? '' : target.doseMl;
  data.settings.ampouleDoseCount = target.targetDoseCount;
  if (!persistData()) return;
  renderAll();
  showToast(
    active && active.id !== target.id
      ? `Wznowiono ampułkę ${target.number}. Poprzednio aktywna ampułka została odłożona.`
      : `Wznowiono ampułkę ${target.number}.`,
    'success',
    8000
  );
}

function formatPausedAmpouleShortList(ampoules) {
  if (!ampoules.length) return 'brak';
  return ampoules
    .map((ampoule) => `nr ${ampoule.number} (${getAmpouleRemainingDoseCount(ampoule.id)} podań)`)
    .join(', ');
}

function renderAmpouleManagement() {
  const active = getActiveAmpoule();
  const paused = getOpenPausedAmpoules();
  const startTodayButtons = [
    el['ampoule-start-today-button'],
    el['ampoule-start-main-button'],
  ].filter(Boolean);
  startTodayButtons.forEach((button) => {
    button.disabled = Boolean(active);
    button.title = active
      ? `Ampułka ${active.number} jest już aktywna. Użyj przycisku „Odłóż aktywną i rozpocznij nową”.`
      : 'Rozpocznij pierwszą ampułkę z dzisiejszą datą';
  });

  const pausedListShort = formatPausedAmpouleShortList(paused);

  if (active) {
    const openWarning = isAmpouleOpenTooLong(active)
      ? ' Przekroczono ustawiony limit czasu od otwarcia.'
      : '';
    const baseSummary = `Aktywna: ampułka ${active.number}, pozostało ${getAmpouleRemainingDoseCount(active.id)} z ${normalizeAmpouleDoseCount(active.targetDoseCount)} podań.${openWarning}`;
    el['ampoule-management-summary'].textContent = paused.length
      ? `${baseSummary} Odłożone: ${pausedListShort}.`
      : `${baseSummary} Brak odłożonych ampułek.`;
    el['ampoule-new-button'].textContent = 'Odłóż aktywną i rozpocznij nową';
    if (el['ampoule-new-help']) {
      el['ampoule-new-help'].textContent = paused.length
        ? `Po kliknięciu ampułka ${active.number} zostanie odłożona. Poniżej masz już odłożone: ${pausedListShort}. Do każdej możesz wrócić przyciskiem „Wznów”.`
        : `Po kliknięciu ampułka ${active.number} zostanie odłożona. Zaraz rozpocznie się nowa ampułka, a tę obecną potem wznowisz z listy odłożonych poniżej.`;
    }
  } else if (paused.length) {
    el['ampoule-management-summary'].textContent =
      `Brak aktywnej ampułki. Odłożone: ${pausedListShort}. Wybierz „Wznów” przy odpowiedniej ampułce albo rozpocznij nową.`;
    el['ampoule-new-button'].textContent = 'Rozpocznij nową ampułkę';
    if (el['ampoule-new-help'])
      el['ampoule-new-help'].textContent =
        'Masz odłożone ampułki. Możesz je wznowić z listy poniżej albo rozpocząć nową.';
  } else {
    el['ampoule-management-summary'].textContent = 'Nie ma aktywnej ani odłożonej ampułki.';
    el['ampoule-new-button'].textContent = 'Rozpocznij nową ampułkę';
    if (el['ampoule-new-help'])
      el['ampoule-new-help'].textContent =
        'Gdy odłożysz aktywną ampułkę, pojawi się tu na liście i będzie można ją później wznowić.';
  }

  const visible = [...data.ampoules]
    .filter((ampoule) => ampoule.status !== 'finished' || ampoule.id === data.activeAmpouleId)
    .sort((a, b) => (a.status === 'active' ? -1 : b.status === 'active' ? 1 : b.number - a.number));
  el['ampoule-list'].innerHTML = visible.length
    ? visible
        .map((ampoule) => {
          const remaining = getAmpouleRemainingMl(ampoule.id);
          const remainingDoses = getAmpouleRemainingDoseCount(ampoule.id);
          const status = ampoule.id === data.activeAmpouleId ? 'Aktywna' : 'Odłożona';
          const openDays = getAmpouleOpenDays(ampoule);
          const tooLong = isAmpouleOpenTooLong(ampoule);
          const action =
            ampoule.id !== data.activeAmpouleId && remainingDoses > 0
              ? `<button class="mini-button" type="button" data-resume-ampoule-id="${ampoule.id}">Wznów</button>`
              : '';
          return `<div class="ampoule-list-item${tooLong ? ' ampoule-list-item--warning' : ''}"><div><strong>Ampułka ${ampoule.number}</strong><span>${status} · start ${formatDateShort(ampoule.startDate)} · otwarta ${openDays} ${plural(openDays, 'dzień', 'dni', 'dni')} · pozostało ${remainingDoses} ${plural(remainingDoses, 'podanie', 'podania', 'podań')} (${formatMl(remaining)} ml)${tooLong ? ' · przekroczony limit' : ''}</span></div>${action}</div>`;
        })
        .join('')
    : '<p class="muted">Lista rozpoczętych ampułek jest pusta.</p>';
}

function saveQuickDraft() {
  if (
    quickDraft.status === 'given' &&
    (!quickDraft.side || !quickDraft.site || !normalizeDose(quickDraft.dose))
  ) {
    showToast('Najpierw wybierz lub powiedz miejsce wkłucia oraz sprawdź dawkę.', 'error');
    return;
  }

  const existingById = quickDraft.id
    ? data.entries.find((item) => item.id === quickDraft.id)
    : null;
  const conflictingEntry = getEntryForDate(quickDraft.date, quickDraft.id || '');
  if (conflictingEntry) {
    showToast('Dla tej daty istnieje już wpis. Otwieram istniejący wpis do edycji.', 'error');
    openEntryDialog(conflictingEntry.id);
    return;
  }

  const entryId = existingById?.id || createId();
  const undoOperation = captureEntryUndoOperation(entryId, existingById);
  let ampouleId = existingById?.ampouleId || quickDraft.ampouleId || '';
  if (!ampouleId && quickDraft.status === 'given') {
    const resolvedAmpouleId = ensureActiveAmpouleForDate(quickDraft.date);
    if (resolvedAmpouleId === null) {
      showToast('Najpierw wybierz odłożoną ampułkę albo rozpocznij nową.', 'error', 6500);
      openAmpouleSettings();
      return;
    }
    ampouleId = resolvedAmpouleId;
  } else if (!ampouleId && quickDraft.status === 'skipped') {
    ampouleId = getActiveAmpoule()?.id || '';
  }
  finalizeEntryUndoOperation(undoOperation, null);

  const entry = sanitizeEntry({
    ...quickDraft,
    id: entryId,
    time:
      !existingById && quickDraft.date === localDateISO()
        ? localTime()
        : quickDraft.time,
    dose: quickDraft.status === 'given' ? quickDraft.dose : '',
    unit: quickDraft.status === 'given' ? quickDraft.unit : '',
    side: quickDraft.status === 'given' ? quickDraft.side : '',
    site: quickDraft.status === 'given' ? quickDraft.site : '',
    ampouleId,
    ampouleDoseMl: getEntryAmpouleDoseSnapshot(quickDraft, ampouleId, existingById),
    correctedAt: existingById ? new Date().toISOString() : '',
    createdAt: existingById?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  if (!entry) {
    applyEntryUndoOperation(undoOperation, {
      persist: false,
      announce: false,
      requireCurrentMatch: false,
      forceRemoveCreatedAmpoules: true,
    });
    showToast('Przygotowany wpis zawiera nieprawidłowe dane.', 'error');
    return;
  }
  if (entry.status === 'given') {
    const capacity = getAmpouleCapacityForEntry(entry, ampouleId, existingById);
    if (!capacity.sufficient) {
      applyEntryUndoOperation(undoOperation, {
        persist: false,
        announce: false,
        requireCurrentMatch: false,
        forceRemoveCreatedAmpoules: true,
      });
      showInsufficientAmpouleError(capacity, existingById);
      openAmpouleSettings();
      return;
    }
  }

  const existingIndex = data.entries.findIndex((item) => item.id === entry.id);
  if (existingIndex >= 0) data.entries[existingIndex] = entry;
  else data.entries.push(entry);
  reconcileAmpouleStatuses();
  finalizeEntryUndoOperation(undoOperation, entry);
  if (!persistData()) {
    applyEntryUndoOperation(undoOperation, {
      persist: false,
      announce: false,
      requireCurrentMatch: false,
      forceRemoveCreatedAmpoules: true,
    });
    return;
  }
  selectedCalendarDate = entry.date;
  calendarCursor = startOfMonth(parseISODate(entry.date));
  resetQuickDraftForToday();
  renderAll();
  const message =
    entry.status === 'given'
      ? `${existingIndex >= 0 ? 'Zmieniono' : 'Zapisano'}: ${formatPlace(entry.side, entry.site)}.`
      : `${existingIndex >= 0 ? 'Zmieniono wpis na' : 'Zapisano'} pominięcie dawki.`;
  showEntryUndo(message, undoOperation);
  speakIfEnabled(message);
}

function useSuggestedPlace() {
  const reference = dateTimeFromEntry(quickDraft) || new Date();
  const suggestion = getSuggestedPlace(reference);
  if (!suggestion.side || !suggestion.site) {
    showToast(
      'Brak aktywnego miejsca w kolejności. Włącz co najmniej jedną pozycję.',
      'error',
      6500
    );
    openSettingsSection('injection-order');
    return;
  }
  quickDraft.side = suggestion.side;
  quickDraft.site = suggestion.site;
  quickDraft.status = 'given';
  if (!quickDraft.unit) quickDraft.unit = data.settings.unit;
  if (!quickDraft.dose) quickDraft.dose = data.settings.defaultDose;
  quickDraftTouched = true;
  lastRecognizedText = formatPlace(suggestion.side, suggestion.site);
  renderToday();
  el['save-button'].focus();
}
function createAmpouleRecord({
  number,
  startDate,
  volumeMl,
  doseMl,
  targetDoseCount,
  status = 'paused',
}) {
  const normalizedVolumeMl = normalizePositiveDecimal(volumeMl) || DEFAULT_AMPOULE_VOLUME_ML;
  const normalizedDoseMl = normalizePositiveDecimal(doseMl) || '1';
  const inferredDoseCount = Math.max(
    1,
    Math.floor(decimalToNumber(normalizedVolumeMl) / decimalToNumber(normalizedDoseMl) + 0.000001)
  );
  return {
    id: `ampoule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    number: normalizeAmpouleNumber(number),
    startDate: isValidIsoDate(startDate) ? startDate : localDateISO(),
    volumeMl: normalizedVolumeMl,
    doseMl: normalizedDoseMl,
    targetDoseCount: normalizeAmpouleDoseCount(targetDoseCount, inferredDoseCount),
    status: ALLOWED_AMPOULE_STATUSES.has(status) ? status : 'paused',
    createdAt: new Date().toISOString(),
    updatedAt: '',
  };
}

function getAmpouleById(id) {
  return data.ampoules.find((ampoule) => ampoule.id === id) || null;
}

function getActiveAmpoule() {
  const ampoule = getAmpouleById(data.activeAmpouleId);
  return ampoule && ampoule.status !== 'finished' ? ampoule : null;
}

function getEntriesForAmpoule(ampouleId) {
  return getEntriesAscending().filter((entry) => entry.ampouleId === ampouleId);
}

function getAmpouleRemainingMl(ampouleId) {
  const ampoule = getAmpouleById(ampouleId);
  if (!ampoule) return 0;
  const doseMl = decimalToNumber(ampoule.doseMl);
  const used = getEntriesForAmpoule(ampouleId)
    .filter((entry) => entry.status === 'given')
    .reduce((sum, entry) => sum + getEntryAmpouleDoseMl(entry, doseMl), 0);
  return Math.max(0, decimalToNumber(ampoule.volumeMl) - used);
}

function getAmpouleUsedDoseCount(ampouleId) {
  return getEntriesForAmpoule(ampouleId).filter((entry) => entry.status === 'given').length;
}

function getAmpouleRemainingDoseCount(ampouleId) {
  const ampoule = getAmpouleById(ampouleId);
  if (!ampoule) return 0;
  return Math.max(0, normalizeAmpouleDoseCount(ampoule.targetDoseCount) - getAmpouleUsedDoseCount(ampouleId));
}

function getAmpouleOpenDays(ampoule) {
  if (!ampoule?.startDate || !isValidIsoDate(ampoule.startDate)) return 0;
  const start = parseISODate(ampoule.startDate);
  const today = parseISODate(localDateISO());
  return Math.max(1, Math.floor((today.getTime() - start.getTime()) / 86400000) + 1);
}

function isAmpouleOpenTooLong(ampoule) {
  const limit = Number(data.settings.ampouleMaxOpenDays) || 0;
  return Boolean(limit && getAmpouleOpenDays(ampoule) > limit);
}

function getOpenPausedAmpoules() {
  return data.ampoules.filter(
    (ampoule) =>
      ampoule.id !== data.activeAmpouleId && getAmpouleRemainingDoseCount(ampoule.id) > 0
  );
}

function nextAmpouleNumber(incrementExisting = true) {
  if (!data.ampoules.length) return normalizeAmpouleNumber(data.settings.ampouleStartNumber);
  const highest = Math.max(
    ...data.ampoules.map((ampoule) => normalizeAmpouleNumber(ampoule.number))
  );
  return incrementExisting ? highest + 1 : highest;
}

function reconcileAmpouleStatuses() {
  data.ampoules.forEach((ampoule) => {
    if (getAmpouleRemainingDoseCount(ampoule.id) <= 0) {
      ampoule.status = 'finished';
      if (data.activeAmpouleId === ampoule.id) data.activeAmpouleId = '';
    } else if (data.activeAmpouleId === ampoule.id) {
      ampoule.status = 'active';
    } else if (ampoule.status === 'active' || ampoule.status === 'finished') {
      ampoule.status = 'paused';
    }
  });
}

function ensureActiveAmpouleForDate(date) {
  const active = getActiveAmpoule();
  if (active) return active.id;
  if (getOpenPausedAmpoules().length) return null;
  const volumeMl = decimalToNumber(data.settings.ampouleVolumeMl);
  const doseMl = getConfiguredAmpouleDoseMl();
  if (!volumeMl || !doseMl) return '';
  const ampoule = createAmpouleRecord({
    number: data.ampoules.length ? nextAmpouleNumber(true) : data.settings.ampouleStartNumber,
    startDate: data.ampoules.length ? date : data.settings.ampouleStartDate || date,
    volumeMl,
    doseMl,
    targetDoseCount: data.settings.ampouleDoseCount,
    status: 'active',
  });
  data.ampoules.push(ampoule);
  data.activeAmpouleId = ampoule.id;
  return ampoule.id;
}

function getAmpouleInfo() {
  const today = localDateISO();
  const todayEntry = getEntryForDate(today);
  const timeline = buildAmpouleTimeline();

  const todayAmpoule = todayEntry?.ampouleId ? getAmpouleById(todayEntry.ampouleId) : null;
  const displayAmpoule =
    todayEntry?.status === 'given' && todayAmpoule
      ? todayAmpoule
      : timeline.activeAmpoule || todayAmpoule;
  if (!displayAmpoule) {
    return {
      configured: false,
      reason: timeline.reason,
      volumeMl: timeline.volumeMl || decimalToNumber(data.settings.ampouleVolumeMl),
      doseMl: timeline.doseMl || getConfiguredAmpouleDoseMl(),
      startDate: timeline.startDate || data.settings.ampouleStartDate,
      pausedCount: getOpenPausedAmpoules().length,
    };
  }

  const active = displayAmpoule;
  const activeRows = timeline.rows.filter((row) => row.ampouleId === active.id);
  const todayRow = [...activeRows].reverse().find((row) => row.entry.date === today);
  const latestRow = activeRows[activeRows.length - 1] || null;
  const currentRemaining = getAmpouleRemainingMl(active.id);
  const remainingBeforeToday = todayRow ? todayRow.remainingBefore : currentRemaining;
  const remainingAfterToday = todayRow ? todayRow.remainingAfter : currentRemaining;
  const todayDoseMl = todayRow ? todayRow.doseMl : 0;
  const completedDoseCount = getAmpouleUsedDoseCount(active.id);
  const dosesLeft = Math.max(
    0,
    normalizeAmpouleDoseCount(active.targetDoseCount) - completedDoseCount
  );

  return {
    configured: true,
    reason: timeline.configured ? '' : timeline.reason,
    startDate: active.startDate,
    volumeMl: decimalToNumber(active.volumeMl),
    doseMl: decimalToNumber(active.doseMl),
    usedBeforeToday: Math.max(0, decimalToNumber(active.volumeMl) - remainingBeforeToday),
    currentRemaining,
    remainingBeforeToday,
    remainingAfterToday,
    ampouleNumber: active.number,
    ampouleStartDate: active.startDate,
    nextAmpouleStartDate: todayRow?.nextAmpouleStartDate || '',
    todayIsLast: Boolean(todayRow?.isLastDose),
    todayStartsNewAmpoule: Boolean(todayRow?.startsNewAmpoule),
    todayEntryStatus: todayEntry?.status || '',
    todayDoseMl,
    todayDoseNumber: todayRow?.doseNumber || 0,
    targetDoseCount: normalizeAmpouleDoseCount(active.targetDoseCount),
    completedDoseCount,
    dosesLeft,
    approximateDosesLeftAfterToday: dosesLeft,
    pausedCount: getOpenPausedAmpoules().length,
    openDays: getAmpouleOpenDays(active),
    maxOpenDays: Number(data.settings.ampouleMaxOpenDays) || 0,
    latestRow,
  };
}

function ampouleSummary(info) {
  if (!info.configured && info.reason === 'paused') {
    return {
      level: 'warning',
      short: 'Wybierz odłożoną ampułkę',
      title: 'Brak aktywnej ampułki',
      text: `Masz ${info.pausedCount} ${plural(info.pausedCount, 'odłożoną ampułkę', 'odłożone ampułki', 'odłożonych ampułek')}. W ustawieniach wybierz „Wznów” albo rozpocznij nową.`,
    };
  }
  if (!info.configured && info.reason === 'finished') {
    return {
      level: 'warning',
      short: 'Rozpocznij nową ampułkę',
      title: 'Poprzednia ampułka została zużyta',
      text: 'Przy następnym zapisanym podaniu aplikacja może rozpocząć kolejną ampułkę albo możesz zrobić to ręcznie w ustawieniach.',
    };
  }
  if (!info.configured && info.reason === 'start') {
    return {
      level: 'warning',
      short: 'Brak daty rozpoczęcia',
      title: 'Ampułka: ustaw datę rozpoczęcia',
      text: 'Ustaw datę rozpoczęcia obecnej ampułki i jej numer. Potem aplikacja pokaże stan ampułki po zapisanych podaniach.',
    };
  }
  if (!info.configured && info.reason === 'dose') {
    return {
      level: 'warning',
      short: 'Brak dawki w ml',
      title: 'Ampułka: brak dawki w ml',
      text: 'Aby liczyć zużycie ampułki, ustaw zużycie na jedno podanie w ml albo wybierz jednostkę ml.',
    };
  }
  if (info.maxOpenDays && info.openDays > info.maxOpenDays) {
    return {
      level: 'danger',
      short: `Ampułka ${info.ampouleNumber}: przekroczony limit otwarcia`,
      title: `Ampułka ${info.ampouleNumber}: sprawdź czas od otwarcia`,
      text: `Ampułka jest otwarta ${info.openDays} ${plural(info.openDays, 'dzień', 'dni', 'dni')}, a ustawiony limit wynosi ${info.maxOpenDays} dni. Aplikacja nie ocenia przydatności leku — sprawdź zalecenia producenta lub lekarza.`,
    };
  }
  if (info.todayIsLast) {
    const pausedText = info.pausedCount ? ' Możesz teraz wznowić odłożoną ampułkę.' : '';
    return {
      level: 'danger',
      short: `Ampułka ${info.ampouleNumber}: wykorzystana`,
      title: `Ampułka ${info.ampouleNumber} została wykorzystana`,
      text: `Zapisano ${info.completedDoseCount} z ${info.targetDoseCount} podań.${pausedText}`,
    };
  }
  if (info.todayStartsNewAmpoule) {
    return {
      level: 'ok',
      short: `Ampułka ${info.ampouleNumber}: ${info.completedDoseCount} z ${info.targetDoseCount}`,
      title: `Ampułka ${info.ampouleNumber}: nowa ampułka`,
      text: `Pozostało ${info.dosesLeft} ${plural(info.dosesLeft, 'podanie', 'podania', 'podań')}.`,
    };
  }
  return {
    level: 'ok',
    short: `Ampułka ${info.ampouleNumber}: ${info.completedDoseCount} z ${info.targetDoseCount}`,
    title: `Ampułka ${info.ampouleNumber}`,
    text: `Pozostało ${info.dosesLeft} ${plural(info.dosesLeft, 'podanie', 'podania', 'podań')}.`,
  };
}

function getConfiguredAmpouleDoseMl() {
  const configured =
    data.settings.unit === 'ml'
      ? decimalToNumber(data.settings.defaultDose)
      : decimalToNumber(data.settings.ampouleDoseMl);
  if (configured) return configured;
  const volume = decimalToNumber(data.settings.ampouleVolumeMl);
  const count = normalizeAmpouleDoseCount(data.settings.ampouleDoseCount);
  return volume && count ? volume / count : 0;
}

function getEntryAmpouleDoseMl(entry, fallbackDoseMl) {
  const historicalDoseMl = decimalToNumber(entry?.ampouleDoseMl);
  if (historicalDoseMl > 0) return historicalDoseMl;
  if (entry?.unit === 'ml') return decimalToNumber(entry.dose) || fallbackDoseMl;
  return fallbackDoseMl;
}

function addDaysISO(iso, days) {
  const date = parseISODate(iso);
  date.setDate(date.getDate() + days);
  return localDateISO(date);
}

function ampouleSortKey(entry) {
  return `${entry.date}T${entry.time || '00:00'}`;
}

function buildAmpouleTimeline({ includePlannedToday = false, plannedToday = null } = {}) {
  const rows = [];
  const today = localDateISO();
  const activeAmpoule = getActiveAmpoule();

  data.ampoules
    .slice()
    .sort((a, b) => a.number - b.number || a.startDate.localeCompare(b.startDate))
    .forEach((ampoule) => {
      const volumeMl = decimalToNumber(ampoule.volumeMl);
      const doseMl = decimalToNumber(ampoule.doseMl);
      const targetDoseCount = normalizeAmpouleDoseCount(ampoule.targetDoseCount);
      let remainingMl = volumeMl;
      let givenCount = 0;
      const ampouleEntries = getEntriesForAmpoule(ampoule.id);
      const hasTodayEntry = ampouleEntries.some((entry) => entry.date === today);
      if (includePlannedToday && activeAmpoule?.id === ampoule.id && !hasTodayEntry) {
        ampouleEntries.push(
          createDefaultDraft({
            ...(plannedToday || {}),
            id: 'planned-today',
            date: today,
            time: plannedToday?.time || data.settings.defaultTime,
            status: 'given',
            ampouleId: ampoule.id,
          })
        );
      }
      ampouleEntries
        .sort((a, b) => ampouleSortKey(a).localeCompare(ampouleSortKey(b)))
        .forEach((entry) => {
          const isGiven = entry.status === 'given';
          const entryDoseMl = isGiven ? getEntryAmpouleDoseMl(entry, doseMl) : 0;
          const remainingBefore = remainingMl;
          const remainingAfter = isGiven
            ? Math.max(0, remainingBefore - entryDoseMl)
            : remainingBefore;
          const startsNewAmpoule = isGiven && givenCount === 0;
          const doseNumber = isGiven ? givenCount + 1 : 0;
          const isLastDose = isGiven && doseNumber >= targetDoseCount;
          if (isGiven) givenCount += 1;
          rows.push({
            entry,
            planned: entry.id === 'planned-today',
            ampouleId: ampoule.id,
            ampouleNumber: ampoule.number,
            ampouleStartDate: ampoule.startDate,
            doseMl: entryDoseMl,
            remainingBefore,
            remainingAfter,
            doseNumber,
            startsNewAmpoule,
            isLastDose,
            nextAmpouleStartDate: isLastDose ? addDaysISO(entry.date, 1) : '',
          });
          remainingMl = remainingAfter;
        });
    });

  if (!activeAmpoule) {
    const pausedCount = getOpenPausedAmpoules().length;
    const configuredDoseMl = getConfiguredAmpouleDoseMl();
    return {
      configured: false,
      reason: pausedCount
        ? 'paused'
        : data.ampoules.length
          ? 'finished'
          : !data.settings.ampouleStartDate
            ? 'start'
            : !configuredDoseMl
              ? 'dose'
              : 'finished',
      rows,
      activeAmpoule: null,
      remainingMl: 0,
      volumeMl: decimalToNumber(data.settings.ampouleVolumeMl),
      doseMl: configuredDoseMl,
      startDate: data.settings.ampouleStartDate,
    };
  }

  return {
    configured: true,
    reason: '',
    rows,
    activeAmpoule,
    remainingMl: getAmpouleRemainingMl(activeAmpoule.id),
    volumeMl: decimalToNumber(activeAmpoule.volumeMl),
    doseMl: decimalToNumber(activeAmpoule.doseMl),
    startDate: activeAmpoule.startDate,
  };
}

function formatMl(value) {
  const rounded = Math.max(0, Math.round((Number(value) || 0) * 100) / 100);
  return String(rounded).replace('.', ',');
}

function getLatestGivenBefore(referenceDate = new Date()) {
  const referenceMs = referenceDate.getTime();
  return (
    getEntriesSorted().find((entry) => {
      if (entry.status !== 'given' || !entry.side || !entry.site) return false;
      const value = dateTimeFromEntry(entry);
      return value && value.getTime() <= referenceMs;
    }) || null
  );
}

function getSuggestedPlace(referenceDate = new Date()) {
  return getSuggestedPlaceForProfile(getActiveProfile(), referenceDate);
}

function getSuggestedPlaceForProfile(profile, referenceDate = new Date()) {
  const order = sanitizeInjectionOrder(profile?.injectionOrder);
  const enabledIndexes = order
    .map((item, index) => (item.enabled ? index : -1))
    .filter((index) => index >= 0);
  if (!enabledIndexes.length) {
    return {
      side: '',
      site: '',
      rotationItemId: '',
      reason: 'empty-order',
      basedOnEntryId: '',
      basedOnPlace: '',
      historyCount: 0,
    };
  }

  const referenceMs = referenceDate.getTime();
  const history = [...(Array.isArray(profile?.entries) ? profile.entries : [])]
    .sort((a, b) =>
      `${a.date}T${a.time || '00:00'}`.localeCompare(`${b.date}T${b.time || '00:00'}`)
    )
    .filter((entry) => {
      if (entry.status !== 'given' || !entry.side || !entry.site) return false;
      const value = dateTimeFromEntry(entry);
      return value && value.getTime() <= referenceMs;
    });

  if (!history.length) {
    const first = order[enabledIndexes[0]];
    return {
      side: first.side,
      site: first.site,
      rotationItemId: first.id,
      reason: 'first-dose',
      basedOnEntryId: '',
      basedOnPlace: '',
      historyCount: 0,
    };
  }

  let cursor = -1;
  let lastMatched = false;
  let lastEntry = null;
  history.forEach((entry) => {
    lastEntry = entry;
    let matchedIndex = -1;
    for (let offset = 1; offset <= order.length; offset += 1) {
      const candidateIndex = (cursor + offset + order.length) % order.length;
      const candidate = order[candidateIndex];
      if (candidate.side === entry.side && candidate.site === entry.site) {
        matchedIndex = candidateIndex;
        break;
      }
    }
    if (matchedIndex >= 0) {
      cursor = matchedIndex;
      lastMatched = true;
    } else {
      cursor = -1;
      lastMatched = false;
    }
  });

  if (!lastMatched) {
    const first = order[enabledIndexes[0]];
    return {
      side: first.side,
      site: first.site,
      rotationItemId: first.id,
      reason: 'last-place-not-in-order',
      basedOnEntryId: lastEntry?.id || '',
      basedOnPlace: lastEntry ? formatPlace(lastEntry.side, lastEntry.site) : '',
      historyCount: history.length,
    };
  }

  let nextIndex = enabledIndexes[0];
  for (let offset = 1; offset <= order.length; offset += 1) {
    const candidateIndex = (cursor + offset) % order.length;
    if (order[candidateIndex].enabled) {
      nextIndex = candidateIndex;
      break;
    }
  }
  const next = order[nextIndex];
  return {
    side: next.side,
    site: next.site,
    rotationItemId: next.id,
    reason: 'after-last-given',
    basedOnEntryId: lastEntry?.id || '',
    basedOnPlace: lastEntry ? formatPlace(lastEntry.side, lastEntry.site) : '',
    historyCount: history.length,
  };
}

function suggestionExplanation(suggestion) {
  if (!suggestion?.side || !suggestion?.site) {
    return 'Brak aktywnych miejsc w kolejności. Włącz co najmniej jedną pozycję w ustawieniach miejsc wkłucia.';
  }
  if (suggestion.reason === 'first-dose') {
    return 'To pierwsza propozycja w historii tego profilu.';
  }
  if (suggestion.reason === 'last-place-not-in-order') {
    return `Ostatnie podane miejsce (${suggestion.basedOnPlace || 'nieznane'}) nie występuje już w kolejności. Propozycja zaczyna od pierwszego aktywnego miejsca.`;
  }
  if (suggestion.reason === 'after-last-given') {
    return `Kolejne aktywne miejsce po ostatnim rzeczywiście podanym zastrzyku: ${suggestion.basedOnPlace}. Pominięte dni nie przesuwają kolejności.`;
  }
  return '';
}

function dateTimeFromEntry(entry) {
  if (!entry?.date || !entry?.time || !isValidIsoDate(entry.date) || !isValidTime(entry.time))
    return null;
  const [year, month, day] = entry.date.split('-').map(Number);
  const [hour, minute] = entry.time.split(':').map(Number);
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}
function normalizeProfileScope(scope) {
  if (scope === 'all') return 'all';
  const available = getAvailableProfiles();
  return available.some((profile) => profile.id === scope) ? scope : data.activeProfileId;
}

function populateProfileScopeSelect(select, scope, allLabel = 'Wszystkie profile') {
  const normalized = normalizeProfileScope(scope);
  if (!select) return normalized;
  const profiles = getAvailableProfiles();
  select.innerHTML = [
    `<option value="all">${escapeHtml(allLabel)}</option>`,
    ...profiles.map(
      (profile) =>
        `<option value="${escapeHtml(profile.id)}">${escapeHtml(profile.icon)} ${escapeHtml(profile.name)}</option>`
    ),
  ].join('');
  select.value = normalized;
  return select.value || data.activeProfileId;
}

function getProfilesForScope(scope) {
  const normalized = normalizeProfileScope(scope);
  return normalized === 'all'
    ? getAvailableProfiles()
    : getAvailableProfiles().filter((profile) => profile.id === normalized);
}

function getScopedEntryRecords(scope, { descending = false, from = '', to = '' } = {}) {
  const records = [];
  getProfilesForScope(scope).forEach((profile) => {
    profile.entries.forEach((entry) => {
      if (from && entry.date < from) return;
      if (to && entry.date > to) return;
      records.push({ profile, entry });
    });
  });
  records.sort((left, right) => {
    const leftKey = `${left.entry.date}T${left.entry.time || '00:00'}`;
    const rightKey = `${right.entry.date}T${right.entry.time || '00:00'}`;
    const order = leftKey.localeCompare(rightKey);
    if (order !== 0) return descending ? -order : order;
    return left.profile.name.localeCompare(right.profile.name, 'pl');
  });
  return records;
}

function groupScopedEntriesByDate(records) {
  const map = new Map();
  records.forEach((record) => {
    if (!map.has(record.entry.date)) map.set(record.entry.date, []);
    map.get(record.entry.date).push(record);
  });
  return map;
}

function profileScopeDescription(scope, count) {
  const profiles = getProfilesForScope(scope);
  const label = scope === 'all' ? 'Wszystkie profile' : profiles[0]?.name || getActiveProfile().name;
  return `${label} · ${count} ${plural(count, 'wpis', 'wpisy', 'wpisów')}`;
}

function getCalendarEntryTargetProfile() {
  if (calendarProfileScope !== 'all')
    return getProfilesForScope(calendarProfileScope)[0] || getActiveProfile();
  return getActiveProfile();
}

function handleCalendarProfileScopeChange() {
  calendarProfileScope = normalizeProfileScope(el['calendar-profile-filter'].value);
  renderCalendar();
  renderSelectedDay();
}

function handleHistoryProfileScopeChange() {
  historyProfileScope = normalizeProfileScope(el['history-profile-filter'].value);
  renderHistory();
}

function clearHistoryFilters() {
  historyProfileScope = 'all';
  el['history-profile-filter'].value = 'all';
  el['history-search'].value = '';
  el['status-filter'].value = 'all';
  el['site-filter'].value = 'all';
  el['history-correction-filter'].value = 'all';
  renderHistory();
  el['history-search'].focus();
}

function activateProfileForEntryAction(profileId) {
  const normalized = normalizeProfileScope(profileId);
  if (normalized === 'all') return false;
  if (normalized === data.activeProfileId) return true;
  if (!setActiveProfileId(normalized, { refresh: false })) {
    showToast('Nie można otworzyć wpisu tego profilu.', 'error');
    return false;
  }
  resetQuickDraftForToday();
  renderProfileControls();
  return true;
}

function selectCalendarDate(iso) {
  selectedCalendarDate = iso;
  const selected = parseISODate(iso);
  if (
    selected.getMonth() !== calendarCursor.getMonth() ||
    selected.getFullYear() !== calendarCursor.getFullYear()
  ) {
    calendarCursor = startOfMonth(selected);
  }
  renderCalendar();
  renderSelectedDay();
}

function changeCalendarMonth(delta) {
  calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() + delta, 1);
  selectedCalendarDate = localDateISO(calendarCursor);
  renderCalendar();
  renderSelectedDay();
}

function goToCalendarToday() {
  const today = localDateISO();
  calendarCursor = startOfMonth(new Date());
  selectedCalendarDate = today;
  renderCalendar();
  renderSelectedDay();
  window.setTimeout(
    () => el['calendar-grid'].querySelector(`[data-date="${today}"]`)?.focus(),
    0
  );
}

function handleCalendarKeydown(event) {
  if (!event.target.matches('[data-date]')) return;
  const deltas = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
  if (!(event.key in deltas)) return;
  event.preventDefault();
  const date = parseISODate(event.target.dataset.date);
  date.setDate(date.getDate() + deltas[event.key]);
  const iso = localDateISO(date);
  selectCalendarDate(iso);
  window.setTimeout(() => el['calendar-grid'].querySelector(`[data-date="${iso}"]`)?.focus(), 0);
}

function handleHistoryAction(event) {
  const editButton = event.target.closest('[data-edit-id]');
  const deleteButton = event.target.closest('[data-delete-id]');
  const button = editButton || deleteButton;
  if (!button) return;
  if (!activateProfileForEntryAction(button.dataset.entryProfileId || data.activeProfileId)) return;
  if (editButton) openEntryDialog(editButton.dataset.editId);
  if (deleteButton) deleteEntry(deleteButton.dataset.deleteId);
}

function handleDayDetailsAction(event) {
  const editButton = event.target.closest('[data-edit-id]');
  if (!editButton) return;
  if (!activateProfileForEntryAction(editButton.dataset.entryProfileId || data.activeProfileId))
    return;
  openEntryDialog(editButton.dataset.editId);
}

function deleteEntryFromDialog() {
  const id = el['entry-id'].value;
  if (id) deleteEntry(id, true);
}

function deleteEntry(id, closeDialogAfter = false) {
  const entry = data.entries.find((item) => item.id === id);
  if (!entry) return;
  if (
    !window.confirm(
      `Usunąć wpis z ${formatDateShort(entry.date)} dla profilu ${getActiveProfile().name}?`
    )
  )
    return;
  const undoOperation = captureEntryUndoOperation(entry.id, entry);
  data.entries = data.entries.filter((item) => item.id !== id);
  reconcileAmpouleStatuses();
  finalizeEntryUndoOperation(undoOperation, null);
  if (!persistData()) {
    applyEntryUndoOperation(undoOperation, {
      persist: false,
      announce: false,
      requireCurrentMatch: false,
    });
    return;
  }
  if (closeDialogAfter) closeEntryDialog();
  resetQuickDraftForToday();
  renderAll();
  showEntryUndo('Wpis został usunięty.', undoOperation);
}
function saveSettings() {
  const dose = normalizeDose(el['settings-dose'].value);
  if (!dose) {
    showToast('Podaj prawidłową dawkę domyślną.', 'error');
    return;
  }
  const profile = getActiveProfile();
  const previousSettings = structuredCloneSafe(profile.settings);
  const previousDoseHistory = structuredCloneSafe(profile.doseHistory);
  const previousAmpoules = structuredCloneSafe(profile.ampoules);
  const unit = ALLOWED_UNITS.has(el['settings-unit'].value) ? el['settings-unit'].value : 'mg';
  const doseChanged =
    Math.abs(decimalToNumber(dose) - decimalToNumber(previousSettings.defaultDose)) > 0.000001 ||
    unit !== previousSettings.unit;
  const effectiveDate = el['settings-dose-effective-date'].value || localDateISO();
  if (doseChanged && (!isValidIsoDate(effectiveDate) || effectiveDate > localDateISO())) {
    showToast('Podaj prawidłową datę zmiany dawki, nie późniejszą niż dzisiaj.', 'error');
    return;
  }

  data.settings.defaultDose = dose;
  data.settings.unit = unit;
  data.settings.defaultTime = isValidTime(el['settings-time'].value)
    ? el['settings-time'].value
    : '20:00';
  if (
    doseChanged &&
    !upsertProfileDoseChange(profile, {
      date: effectiveDate,
      dose,
      unit,
      note: el['settings-dose-change-note'].value,
    })
  ) {
    profile.settings = previousSettings;
    profile.doseHistory = previousDoseHistory;
    showToast('Nie udało się zapisać historii zmiany dawki.', 'error');
    return;
  }
  const activeAmpoule = getActiveAmpoule();
  if (activeAmpoule && data.settings.unit === 'ml') {
    activeAmpoule.doseMl = normalizePositiveDecimal(dose);
    activeAmpoule.updatedAt = new Date().toISOString();
    reconcileAmpouleStatuses();
  }
  if (!persistData()) {
    profile.settings = previousSettings;
    profile.doseHistory = previousDoseHistory;
    profile.ampoules = previousAmpoules;
    return;
  }
  if (!quickDraftTouched && !quickDraft.id) resetQuickDraftForToday();
  renderAll();
  showToast(
    quickDraftTouched
      ? `Dawka i godzina zostały zapisane${doseChanged ? ' wraz z historią zmiany' : ''}. Przygotowany wpis pozostał bez zmian.`
      : `Dawka i godzina zostały zapisane${doseChanged ? ' wraz z historią zmiany' : ''}.`,
    'success'
  );
}

function saveAmpouleSettings() {
  const ampouleStartNumber = normalizeAmpouleNumber(el['ampoule-start-number'].value);
  const ampouleVolume =
    normalizePositiveDecimal(el['ampoule-volume'].value) || DEFAULT_AMPOULE_VOLUME_ML;
  const ampouleDoseMl = normalizeOptionalPositiveDecimal(el['ampoule-dose-ml'].value);
  const ampouleDoseCount = normalizeAmpouleDoseCount(el['ampoule-dose-count'].value);
  const ampouleStartDate = el['ampoule-start-date'].value;
  const ampouleMaxOpenDays = normalizeOptionalDayLimit(el['ampoule-max-open-days'].value);
  if (ampouleStartDate && !isValidIsoDate(ampouleStartDate)) {
    showToast('Podaj prawidłową datę rozpoczęcia ampułki.', 'error');
    return;
  }
  if (el['ampoule-dose-ml'].value.trim() && !ampouleDoseMl) {
    showToast('Podaj prawidłową wartość ml na jedno podanie.', 'error');
    return;
  }
  if (el['ampoule-max-open-days'].value.trim() && !ampouleMaxOpenDays) {
    showToast('Podaj prawidłowy limit dni od 1 do 365.', 'error');
    return;
  }

  data.settings.ampouleStartDate = ampouleStartDate || '';
  data.settings.ampouleStartNumber = ampouleStartNumber;
  data.settings.ampouleVolumeMl = ampouleVolume;
  data.settings.ampouleDoseMl = ampouleDoseMl;
  data.settings.ampouleDoseCount = ampouleDoseCount;
  data.settings.ampouleMaxOpenDays = ampouleMaxOpenDays;

  const configuredDoseMl = getConfiguredAmpouleDoseMl();
  const active = getActiveAmpoule();
  if (active && configuredDoseMl) {
    active.number = ampouleStartNumber;
    active.startDate = ampouleStartDate || active.startDate;
    active.volumeMl = ampouleVolume;
    active.doseMl = normalizePositiveDecimal(configuredDoseMl);
    active.targetDoseCount = ampouleDoseCount;
    active.updatedAt = new Date().toISOString();
  } else if (!data.ampoules.length && ampouleStartDate && configuredDoseMl) {
    const ampoule = createAmpouleRecord({
      number: ampouleStartNumber,
      startDate: ampouleStartDate,
      volumeMl: ampouleVolume,
      doseMl: configuredDoseMl,
      targetDoseCount: ampouleDoseCount,
      status: 'active',
    });
    data.ampoules.push(ampoule);
    data.activeAmpouleId = ampoule.id;
  }
  reconcileAmpouleStatuses();
  if (!persistData()) return;
  renderAll();
  showToast('Ustawienia ampułki zostały zapisane.', 'success');
}

function saveVoiceSettings() {
  data.settings.voiceFeedback = el['voice-feedback-toggle'].checked;
  data.settings.voiceConfirm = el['voice-confirm-toggle'].checked;
  if (!persistData()) return;
  renderSettings();
  showToast('Ustawienia obsługi głosowej zostały zapisane.', 'success');
}

async function saveReminderSettings() {
  const time = el['reminder-time'].value || '21:00';
  const enabled = el['reminder-enabled-toggle'].checked;
  const currentPermission = isNativeAndroidApp()
    ? await window.NativeBridge.notificationPermission()
    : 'Notification' in window
      ? Notification.permission
      : 'unsupported';
  if (enabled && currentPermission !== 'granted') {
    const permission = await requestNotificationPermission();
    if (permission !== 'granted') {
      el['reminder-enabled-toggle'].checked = false;
      showToast('Nie można włączyć przypomnienia bez zgody na powiadomienia.', 'error');
      return;
    }
  }
  data.settings.reminderEnabled = enabled;
  data.settings.reminderTime = isValidTime(time) ? time : '21:00';
  if (!persistData()) return;
  const syncResult = await syncReminderStateWithServiceWorker();
  if (!isNativeAndroidApp()) scheduleDailyReminder();
  await registerPeriodicReminder();
  checkReminderDue();
  renderSettings();
  const diagnostics = await refreshReminderDiagnostics();
  if (enabled && (!syncResult?.scheduled || !diagnostics?.scheduledProfiles)) {
    showToast(
      'Ustawienia zapisano, ale system nie potwierdził przypomnienia. Sprawdź jego stan poniżej.',
      'error'
    );
    return;
  }
  showToast(
    enabled && diagnostics?.scheduleMode === 'inexact'
      ? `Przypomnienie ustawiono na ${time}, ale Android może je nieznacznie opóźnić.`
      : enabled
        ? `Przypomnienie ustawiono na ${time}.`
        : 'Przypomnienie zostało wyłączone.',
    'success'
  );
}

function openDataDialog(dialog, trigger) {
  if (!dialog) return;
  dataDialogReturnTarget = trigger || document.activeElement;
  if (!dialog.open) dialog.showModal();
}

function closeDataDialog(dialog) {
  if (dialog?.open) dialog.close();
}

function returnToDataSection() {
  const section = el['data-backup-section'];
  window.setTimeout(() => {
    section?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (dataDialogReturnTarget instanceof HTMLElement)
      dataDialogReturnTarget.focus({ preventScroll: true });
    dataDialogReturnTarget = null;
  }, 40);
}

function openReportPreview(trigger = null) {
  const config = getReportConfiguration();
  if (!config) return;
  const frame = el['report-preview-frame'];
  frame.srcdoc = reportDocumentHtml(config);
  frame.onload = () => {
    try {
      const height = Math.max(720, frame.contentDocument?.documentElement?.scrollHeight || 720);
      frame.style.height = `${height}px`;
    } catch {}
  };
  const returnTarget = trigger?.nodeType === 1 ? trigger : el['report-preview-button'];
  openDataDialog(el['report-preview-dialog'], returnTarget);
}

function printReportPreview() {
  const frameWindow = el['report-preview-frame']?.contentWindow;
  if (!frameWindow) {
    showToast('Nie udało się otworzyć podglądu raportu.', 'error');
    return;
  }
  frameWindow.focus();
  frameWindow.print();
}

function openExportReportPanel(trigger = null) {
  const returnTarget = trigger?.nodeType === 1 ? trigger : el['export-report-button'];
  openDataDialog(el['export-report-dialog'], returnTarget);
  window.setTimeout(() => el['export-pdf-button']?.focus(), 30);
}

function openBackupPanel() {
  clearPendingImportPreview();
  renderAutomaticBackupState();
  openDataDialog(el['backup-dialog'], el['backup-panel-button']);
  window.setTimeout(() => el['export-json-button']?.focus(), 30);
}
function withProfileContext(profileId, callback) {
  const previousProfileId = data.activeProfileId;
  data.activeProfileId = profileId;
  try {
    return callback();
  } finally {
    data.activeProfileId = previousProfileId;
  }
}

function getAmpouleRowsByEntryId(profileId = data.activeProfileId) {
  return withProfileContext(profileId, () => {
    const timeline = buildAmpouleTimeline({ includePlannedToday: false });
    const rowsById = new Map();
    timeline.rows.forEach((row) => {
      if (row.entry?.id && !row.planned) rowsById.set(row.entry.id, row);
    });
    return { timeline, rowsById };
  });
}

function formatReportAmpouleCell(row) {
  if (!row) return '—';
  const suffixes = [];
  if (row.startsNewAmpoule) suffixes.push('rozpoczęcie');
  if (row.isLastDose) suffixes.push('koniec');
  return suffixes.length
    ? `${row.ampouleNumber} — ${suffixes.join(', ')}`
    : String(row.ampouleNumber);
}

function formatReportRemainingCell(row) {
  if (!row) return '—';
  if (row.entry.status !== 'given') return `bez zmian, ${formatMl(row.remainingAfter)} ml`;
  return `${formatMl(row.remainingAfter)} ml`;
}

function ampouleReportSummary(info) {
  if (!info.configured) {
    if (info.reason === 'paused')
      return {
        number: '—',
        text: 'brak aktywnej ampułki; dostępna jest odłożona ampułka do wznowienia',
      };
    if (info.reason === 'finished')
      return { number: '—', text: 'poprzednia ampułka została zużyta' };
    return {
      number: '—',
      text: info.reason === 'dose' ? 'brak dawki w ml do obliczeń' : 'brak daty startu ampułki',
    };
  }
  if (info.todayIsLast)
    return {
      number: String(info.ampouleNumber),
      text: `start ${formatDateShort(info.ampouleStartDate)}, dzisiaj ostatni zastrzyk`,
    };
  if (info.todayStartsNewAmpoule)
    return {
      number: String(info.ampouleNumber),
      text: `nowa ampułka od ${formatDateShort(info.ampouleStartDate)}, około ${formatMl(info.remainingAfterToday)} ml po dzisiejszej dawce`,
    };
  return {
    number: String(info.ampouleNumber),
    text: `start ${formatDateShort(info.ampouleStartDate)}, około ${formatMl(info.remainingAfterToday)} ml po dzisiejszej dawce`,
  };
}

function renderReportConfiguration() {
  reportProfileScope = populateProfileScopeSelect(
    el['report-profile-filter'],
    reportProfileScope,
    'Wszystkie profile'
  );
  if (el['report-include-ampoules'].checked === undefined)
    el['report-include-ampoules'].checked = true;
  renderReportConfigurationSummary();
}

function handleReportConfigurationChange() {
  reportProfileScope = normalizeProfileScope(el['report-profile-filter'].value);
  renderReportConfigurationSummary();
}

function renderReportConfigurationSummary() {
  const config = getReportConfiguration({ notify: false });
  if (!config) {
    el['report-scope-summary'].textContent = 'Nieprawidłowy zakres dat';
    return;
  }
  const ampoules = config.includeAmpoules ? 'z ampułkami' : 'bez ampułek';
  el['report-scope-summary'].textContent =
    `${config.scopeLabel} · ${config.periodText} · ${ampoules}`;
}

function getReportConfiguration({ notify = true } = {}) {
  const scope = normalizeProfileScope(
    el['report-profile-filter']?.value || reportProfileScope || data.activeProfileId
  );
  const from = isValidIsoDate(el['report-date-from']?.value) ? el['report-date-from'].value : '';
  const to = isValidIsoDate(el['report-date-to']?.value) ? el['report-date-to'].value : '';
  if (from && to && from > to) {
    if (notify) showToast('Data „od” nie może być późniejsza niż data „do”.', 'error');
    return null;
  }
  const profiles = getProfilesForScope(scope);
  const includeAmpoules = el['report-include-ampoules']
    ? Boolean(el['report-include-ampoules'].checked)
    : true;
  const records = getScopedEntryRecords(scope, { from, to }).map(({ profile, entry }) => ({
    profile,
    entry,
    ampouleRow: null,
  }));
  if (includeAmpoules) {
    const rowsByProfile = new Map(
      profiles.map((profile) => [profile.id, getAmpouleRowsByEntryId(profile.id).rowsById])
    );
    records.forEach((record) => {
      record.ampouleRow = rowsByProfile.get(record.profile.id)?.get(record.entry.id) || null;
    });
  }
  const scopeLabel =
    scope === 'all' ? 'Wszystkie profile' : profiles[0]?.name || getActiveProfile().name;
  const periodText =
    from || to
      ? `${from ? formatDateShort(from) : 'początek'} – ${to ? formatDateShort(to) : 'dzisiaj'}`
      : getReportPeriodText(records.map((record) => record.entry));
  return { scope, profiles, records, includeAmpoules, from, to, scopeLabel, periodText };
}

function getReportPeriodText(entries) {
  if (!entries.length) return 'brak wpisów';
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  return `${formatDateShort(sorted[0].date)} – ${formatDateShort(sorted[sorted.length - 1].date)}`;
}

function getReportColumns(config) {
  const columns = [];
  if (config.profiles.length > 1) columns.push({ key: 'profile', label: 'Profil', weight: 125 });
  columns.push(
    { key: 'date', label: 'Data podania', weight: 120 },
    { key: 'time', label: 'Godzina', weight: 80 },
    { key: 'dose', label: 'Dawka', weight: 100 },
    { key: 'place', label: 'Miejsce', weight: 165 },
    { key: 'status', label: 'Status', weight: 95 }
  );
  if (config.includeAmpoules)
    columns.push(
      { key: 'ampoule', label: 'Ampułka', weight: 115 },
      { key: 'remaining', label: 'Pozostało po wpisie', weight: 170 }
    );
  columns.push({ key: 'note', label: 'Uwagi', weight: 240 });
  return columns;
}

function getReportRecordValue(record, key) {
  const { profile, entry, ampouleRow } = record;
  const values = {
    profile: profile.name,
    date: formatDateShort(entry.date),
    time: entry.time || '—',
    dose: entry.status === 'given' ? `${formatDose(entry.dose)} ${entry.unit}` : '—',
    place: entry.status === 'given' ? formatPlace(entry.side, entry.site) : '—',
    status: entry.status === 'given' ? 'Podano' : 'Pominięto',
    ampoule: formatReportAmpouleCell(ampouleRow),
    remaining: formatReportRemainingCell(ampouleRow),
    note: entry.note || '—',
  };
  return values[key] ?? '—';
}

function getReportFilenameScope(config) {
  return config.scope === 'all' ? 'wszystkie-profile' : safeFilenamePart(config.scopeLabel);
}

function getReportFourthSummary(config) {
  if (config.profiles.length > 1)
    return { number: String(config.profiles.length), text: 'profile w raporcie' };
  if (!config.includeAmpoules)
    return { number: String(config.profiles.length), text: 'profil w raporcie' };
  return withProfileContext(config.profiles[0].id, () => ampouleReportSummary(getAmpouleInfo()));
}

function getDoctorReportProfile(config) {
  return config?.profiles?.length === 1 ? config.profiles[0] : null;
}

function getDoctorReportLines(profile) {
  if (!profile) return [];
  const medical = profile.medical;
  const latest = getLatestProfileMeasurements(profile);
  const regularity = buildProfileRegularityStats(profile, 30);
  const ampouleStats = buildProfileAmpouleUsageStats(profile);
  const doseChanges = profile.doseHistory
    .slice(0, 3)
    .map((change) => `${formatDateShort(change.date)}: ${formatDose(change.dose)} ${change.unit}`)
    .join('; ');
  const lines = [
    `Aktualna dawka: ${formatDose(profile.settings.defaultDose)} ${profile.settings.unit}. Preparat: ${medical.medicationName || '—'}.`,
    `Data urodzenia: ${medical.birthDate ? formatDateShort(medical.birthDate) : '—'}. Lekarz: ${medical.doctorName || '—'}. Poradnia: ${medical.clinicName || '—'}.`,
    `Ostatnie pomiary: wzrost ${latest.height ? `${formatDose(latest.height.heightCm)} cm (${formatDateShort(latest.height.date)})` : '—'}, masa ${latest.weight ? `${formatDose(latest.weight.weightKg)} kg (${formatDateShort(latest.weight.date)})` : '—'}.`,
    `Regularność: ${regularity.given}/${regularity.totalDays} monitorowanych dni (${regularity.regularityPercent}%), pominięto ${regularity.skipped}, brak wpisu ${regularity.missing}.`,
    `Ampułki: rozpoczęto ${ampouleStats.opened}, zakończono ${ampouleStats.finished}, zapisane zużycie ${formatMl(ampouleStats.registeredUsedMl)} ml.`,
  ];
  if (doseChanges) lines.push(`Ostatnie zmiany dawki: ${doseChanges}.`);
  if (medical.diagnosis) lines.push(`Rozpoznanie / ważne informacje: ${medical.diagnosis}`);
  if (medical.notes) lines.push(`Dodatkowe uwagi medyczne: ${medical.notes}`);
  return lines;
}

function buildDoctorReportProfileHtml(config) {
  const profile = getDoctorReportProfile(config);
  if (!profile) return '';
  const medical = profile.medical;
  const latest = getLatestProfileMeasurements(profile);
  const regularity = buildProfileRegularityStats(profile, 30);
  const ampouleStats = buildProfileAmpouleUsageStats(profile);
  const definition = (label, value) =>
    `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value || '—')}</dd></div>`;
  const measurements = profile.measurements
    .slice(0, 10)
    .map(
      (measurement) => `
        <tr><td>${escapeHtml(formatDateShort(measurement.date))}</td><td>${measurement.heightCm ? `${escapeHtml(formatDose(measurement.heightCm))} cm` : '—'}</td><td>${measurement.weightKg ? `${escapeHtml(formatDose(measurement.weightKg))} kg` : '—'}</td><td>${escapeHtml(measurement.note || '—')}</td></tr>`
    )
    .join('');
  const doseHistory = profile.doseHistory
    .slice(0, 10)
    .map(
      (change) => `
        <tr><td>${escapeHtml(formatDateShort(change.date))}</td><td>${escapeHtml(formatDose(change.dose))} ${escapeHtml(change.unit)}</td><td>${escapeHtml(change.note || '—')}</td></tr>`
    )
    .join('');
  return `
    <section class="doctor-profile-summary">
      <h2>Dane profilu i leczenia</h2>
      <dl class="doctor-profile-grid">
        ${definition('Profil', profile.name)}
        ${definition('Data urodzenia', medical.birthDate ? formatDateShort(medical.birthDate) : '—')}
        ${definition('Lekarz prowadzący', medical.doctorName)}
        ${definition('Poradnia / placówka', medical.clinicName)}
        ${definition('Preparat', medical.medicationName)}
        ${definition('Aktualna dawka', `${formatDose(profile.settings.defaultDose)} ${profile.settings.unit}`)}
        ${definition('Ostatni wzrost', latest.height ? `${formatDose(latest.height.heightCm)} cm (${formatDateShort(latest.height.date)})` : '—')}
        ${definition('Ostatnia masa', latest.weight ? `${formatDose(latest.weight.weightKg)} kg (${formatDateShort(latest.weight.date)})` : '—')}
        ${definition('Regularność 30 dni', `${regularity.given}/${regularity.totalDays} dni (${regularity.regularityPercent}%)`)}
        ${definition('Zużycie ampułek', `${formatMl(ampouleStats.registeredUsedMl)} ml · ${ampouleStats.finished}/${ampouleStats.opened} zakończonych`)}
      </dl>
      ${medical.diagnosis ? `<div class="doctor-note"><strong>Rozpoznanie i ważne informacje</strong><p>${escapeHtml(medical.diagnosis)}</p></div>` : ''}
      ${medical.notes ? `<div class="doctor-note"><strong>Dodatkowe uwagi medyczne</strong><p>${escapeHtml(medical.notes)}</p></div>` : ''}
      <div class="doctor-detail-columns">
        <section>
          <h3>Ostatnie pomiary</h3>
          <table class="doctor-compact-table"><thead><tr><th>Data</th><th>Wzrost</th><th>Masa</th><th>Uwagi</th></tr></thead><tbody>${measurements || '<tr><td colspan="4">Brak pomiarów.</td></tr>'}</tbody></table>
        </section>
        <section>
          <h3>Historia zmian dawki</h3>
          <table class="doctor-compact-table"><thead><tr><th>Od</th><th>Dawka</th><th>Powód / zalecenie</th></tr></thead><tbody>${doseHistory || '<tr><td colspan="3">Brak zapisanych zmian.</td></tr>'}</tbody></table>
        </section>
      </div>
    </section>`;
}

function buildReportTableRows(config) {
  const columns = getReportColumns(config);
  return config.records
    .map(
      (record) =>
        `<tr>${columns.map((column) => `<td>${escapeHtml(getReportRecordValue(record, column.key))}</td>`).join('')}</tr>`
    )
    .join('');
}

function buildReportBodyForConfig(config) {
  if (!config) return '<p>Nieprawidłowy zakres raportu.</p>';
  const given = config.records.filter(({ entry }) => entry.status === 'given').length;
  const skipped = config.records.filter(({ entry }) => entry.status === 'skipped').length;
  const fourth = getReportFourthSummary(config);
  const columns = getReportColumns(config);
  return `
      <h1>Dzienniczek Hormonu — ${escapeHtml(config.scopeLabel)}</h1>
      <p class="generated">Raport dla: ${escapeHtml(config.scopeLabel)}</p>
      <p class="generated">Raport wygenerowano: ${escapeHtml(new Intl.DateTimeFormat('pl-PL', { dateStyle: 'long', timeStyle: 'short' }).format(new Date()))}</p>
      <p class="generated">Zakres wpisów: ${escapeHtml(config.periodText)}</p>
      ${buildDoctorReportProfileHtml(config)}
      <div class="summary">
        <div><strong>${config.records.length}</strong><span>wszystkich wpisów</span></div>
        <div><strong>${given}</strong><span>podań</span></div>
        <div><strong>${skipped}</strong><span>pominiętych</span></div>
        <div><strong>${escapeHtml(fourth.number)}</strong><span>${escapeHtml(fourth.text)}</span></div>
      </div>
      <table>
        <thead><tr>${columns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join('')}</tr></thead>
        <tbody>${buildReportTableRows(config) || `<tr><td colspan="${columns.length}">Brak wpisów.</td></tr>`}</tbody>
      </table>
      <p class="footer">Aplikacja nie dobiera dawki i nie zastępuje zaleceń lekarza.</p>`;
}

function reportDocumentHtml(config = getReportConfiguration({ notify: false })) {
  const title = config?.scopeLabel || 'raport';
  return `<!doctype html><html lang="pl">
      <head><meta charset="utf-8"><title>Raport – ${escapeHtml(title)} – Dzienniczek Hormonu</title>
      <style>
        @page { size: A4 landscape; margin: 14mm; }
        * { box-sizing: border-box; }
        html { background: #eef3f6; }
        body { font-family: Arial, sans-serif; color: #17324d; margin: 0; padding: 24px; background: #eef3f6; }
        .report-sheet { max-width: 1120px; margin: 0 auto; padding: 36px; background: #fff; box-shadow: 0 8px 30px rgba(23,50,77,.12); }
        h1 { margin: 0 0 4px; font-size: 24px; }
        .generated, .footer { color: #60768a; font-size: 12px; }
        .summary { display: flex; flex-wrap: wrap; gap: 12px; margin: 18px 0; }
        .summary div { border: 1px solid #d9e5ed; border-radius: 10px; padding: 10px 14px; min-width: 130px; flex: 1; }
        .summary strong { display: block; font-size: 20px; color: #0e927f; }
        .summary span { font-size: 12px; color: #60768a; }
        .doctor-profile-summary { margin: 18px 0 22px; padding: 16px; border: 1px solid #cfdce5; border-radius: 12px; }
        .doctor-profile-summary h2 { margin: 0 0 12px; font-size: 17px; }
        .doctor-profile-summary h3 { margin: 14px 0 7px; font-size: 13px; }
        .doctor-profile-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px 18px; margin: 0; }
        .doctor-profile-grid div { display: grid; grid-template-columns: 130px minmax(0, 1fr); gap: 8px; }
        .doctor-profile-grid dt { color: #60768a; font-size: 10px; font-weight: 700; }
        .doctor-profile-grid dd { margin: 0; font-size: 11px; }
        .doctor-note { margin-top: 10px; padding: 9px; border-radius: 8px; background: #f5f9fb; }
        .doctor-note strong { font-size: 11px; }
        .doctor-note p { margin: 4px 0 0; white-space: pre-line; font-size: 10px; }
        .doctor-detail-columns { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
        .doctor-compact-table { margin-top: 0; font-size: 9px; }
        table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 10px; }
        th, td { border: 1px solid #cfdce5; padding: 7px; text-align: left; vertical-align: top; }
        th { background: #e9f7f4; }
        tr:nth-child(even) td { background: #f8fbfd; }
        thead { display: table-header-group; }
        tr { break-inside: avoid; page-break-inside: avoid; }
        @media screen and (max-width: 760px) {
          body { padding: 10px; }
          .report-sheet { padding: 18px 14px; box-shadow: none; }
          .summary { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
          .summary div { min-width: 0; }
          .doctor-profile-grid, .doctor-detail-columns { grid-template-columns: 1fr; }
          .doctor-profile-grid div { grid-template-columns: 110px minmax(0, 1fr); }
          table { font-size: 9px; }
          th, td { padding: 5px 4px; }
        }
        @media print { html, body { background: #fff; } body { padding: 0; } .report-sheet { max-width: none; margin: 0; padding: 0; box-shadow: none; } .doctor-detail-columns section { break-inside: avoid; } }
      </style></head><body><main class="report-sheet">${buildReportBodyForConfig(config)}</main></body></html>`;
}

async function exportPdf() {
  const config = getReportConfiguration();
  if (!config) return false;
  try {
    showToast('Tworzenie raportu PDF…');
    const blob = await createReportPdfBlob(config);
    downloadBlob(
      `dzienniczek-raport-${getReportFilenameScope(config)}-${localDateISO()}.pdf`,
      blob
    );
    showToast('Pobrano raport PDF.', 'success');
    return true;
  } catch (error) {
    console.error('Nie udało się utworzyć PDF:', error);
    showToast('Nie udało się utworzyć raportu PDF.', 'error');
    return false;
  }
}

async function createReportPdfBlob(config = getReportConfiguration()) {
  if (!config) throw new Error('Nieprawidłowa konfiguracja raportu.');
  const pageCanvases = renderReportPdfPages(config);
  const jpegPages = [];
  for (const canvas of pageCanvases) {
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (value) =>
          value ? resolve(value) : reject(new Error('Nie udało się utworzyć strony PDF.')),
        'image/jpeg',
        0.92
      );
    });
    jpegPages.push(new Uint8Array(await blob.arrayBuffer()));
  }
  return buildPdfFromJpegPages(jpegPages, 1587, 1123);
}

function getReportRowsForCanvas(config) {
  const columns = getReportColumns(config);
  return config.records.map((record) =>
    columns.map((column) => getReportRecordValue(record, column.key))
  );
}

function renderReportPdfPages(config) {
  const width = 1587,
    height = 1123,
    margin = 58,
    tableWidth = width - margin * 2;
  const definitions = getReportColumns(config);
  const totalWeight = definitions.reduce((sum, column) => sum + column.weight, 0);
  const columns = definitions.map((column) => (tableWidth * column.weight) / totalWeight);
  const headers = definitions.map((column) => column.label);
  const rows = getReportRowsForCanvas(config);
  const fourth = getReportFourthSummary(config);
  const doctorProfile = getDoctorReportProfile(config);
  const doctorLines = doctorProfile ? getDoctorReportLines(doctorProfile).slice(0, 8) : [];
  const generated = new Intl.DateTimeFormat('pl-PL', {
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(new Date());
  const pages = [];
  let page = null,
    ctx = null,
    y = 0;

  const createPage = (firstPage) => {
    page = document.createElement('canvas');
    page.width = width;
    page.height = height;
    ctx = page.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.textBaseline = 'top';
    if (firstPage) {
      ctx.fillStyle = '#17324d';
      ctx.font = '700 38px Arial, sans-serif';
      ctx.fillText(`Dzienniczek Hormonu — ${config.scopeLabel}`, margin, margin);
      ctx.font = '20px Arial, sans-serif';
      ctx.fillStyle = '#60768a';
      ctx.fillText(`Raport dla: ${config.scopeLabel}`, margin, margin + 54);
      ctx.fillText(`Raport wygenerowano: ${generated}`, margin, margin + 82);
      ctx.fillText(`Zakres wpisów: ${config.periodText}`, margin, margin + 110);
      let summaryY = margin + 154;
      doctorLines.forEach((line, index) => {
        drawPdfCellText(
          ctx,
          line,
          margin,
          margin + 148 + index * 27,
          tableWidth,
          17,
          index < 2 ? '#17324d' : '#526c80',
          index === 0,
          1
        );
      });
      if (doctorLines.length) summaryY += doctorLines.length * 27 + 12;
      drawPdfSummaryCards(ctx, margin, summaryY, tableWidth, config.records, fourth);
      y = summaryY + 126;
    } else {
      ctx.font = '700 25px Arial, sans-serif';
      ctx.fillStyle = '#17324d';
      ctx.fillText(`Dzienniczek Hormonu — ${config.scopeLabel} — ciąg dalszy`, margin, margin);
      y = margin + 48;
    }
    y = drawPdfTableHeader(ctx, margin, y, columns, headers);
    pages.push(page);
  };

  createPage(true);
  if (!rows.length) {
    drawPdfCellText(
      ctx,
      'Brak wpisów.',
      margin + 10,
      y + 10,
      tableWidth - 20,
      18,
      '#17324d',
      false
    );
    ctx.strokeStyle = '#cfdce5';
    ctx.strokeRect(margin, y, tableWidth, 44);
  } else
    rows.forEach((row) => {
      const rowHeight = measurePdfRowHeight(ctx, row, columns);
      if (y + rowHeight > height - margin - 42) createPage(false);
      drawPdfTableRow(ctx, margin, y, columns, row, rowHeight);
      y += rowHeight;
    });
  pages.forEach((canvas, index) => {
    const pageCtx = canvas.getContext('2d');
    pageCtx.font = '17px Arial, sans-serif';
    pageCtx.fillStyle = '#60768a';
    pageCtx.fillText(
      'Aplikacja nie dobiera dawki i nie zastępuje zaleceń lekarza.',
      margin,
      height - margin + 10
    );
    pageCtx.textAlign = 'right';
    pageCtx.fillText(`Strona ${index + 1} z ${pages.length}`, width - margin, height - margin + 10);
    pageCtx.textAlign = 'left';
  });
  return pages;
}

function drawPdfSummaryCards(ctx, x, y, width, records, fourth) {
  const gap = 14,
    cardWidth = (width - gap * 3) / 4;
  const cards = [
    [String(records.length), 'wszystkich wpisów'],
    [String(records.filter(({ entry }) => entry.status === 'given').length), 'podań'],
    [String(records.filter(({ entry }) => entry.status === 'skipped').length), 'pominiętych'],
    [fourth.number, fourth.text],
  ];
  cards.forEach(([value, label], index) => {
    const left = x + index * (cardWidth + gap);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#d9e5ed';
    ctx.lineWidth = 2;
    roundRectPath(ctx, left, y, cardWidth, 92, 13);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#0e927f';
    ctx.font = '700 27px Arial, sans-serif';
    ctx.fillText(String(value), left + 14, y + 12);
    drawPdfCellText(ctx, String(label), left + 14, y + 49, cardWidth - 28, 16, '#60768a', false, 2);
  });
}

function drawPdfTableHeader(ctx, x, y, columns, headers) {
  let left = x;
  const height = 46;
  headers.forEach((header, index) => {
    ctx.fillStyle = '#e9f7f4';
    ctx.strokeStyle = '#cfdce5';
    ctx.lineWidth = 1;
    ctx.fillRect(left, y, columns[index], height);
    ctx.strokeRect(left, y, columns[index], height);
    drawPdfCellText(ctx, header, left + 7, y + 9, columns[index] - 14, 15, '#17324d', true, 2);
    left += columns[index];
  });
  return y + height;
}

function measurePdfRowHeight(ctx, row, columns) {
  let maxLines = 1;
  row.forEach((value, index) => {
    const lines = wrapCanvasText(ctx, String(value), columns[index] - 14, '15px Arial, sans-serif');
    maxLines = Math.max(maxLines, Math.min(lines.length, index === row.length - 1 ? 5 : 3));
  });
  return Math.max(40, 16 + maxLines * 20);
}

function drawPdfTableRow(ctx, x, y, columns, row, height) {
  let left = x;
  row.forEach((value, index) => {
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#cfdce5';
    ctx.lineWidth = 1;
    ctx.fillRect(left, y, columns[index], height);
    ctx.strokeRect(left, y, columns[index], height);
    drawPdfCellText(
      ctx,
      String(value),
      left + 7,
      y + 8,
      columns[index] - 14,
      15,
      '#17324d',
      false,
      index === row.length - 1 ? 5 : 3
    );
    left += columns[index];
  });
}

function drawPdfCellText(ctx, text, x, y, maxWidth, fontSize, color, bold = false, maxLines = 3) {
  const font = `${bold ? '700 ' : ''}${fontSize}px Arial, sans-serif`,
    lines = wrapCanvasText(ctx, text, maxWidth, font);
  ctx.font = font;
  ctx.fillStyle = color;
  lines.slice(0, maxLines).forEach((line, index) => {
    let value = line;
    if (index === maxLines - 1 && lines.length > maxLines) value = `${line.replace(/[. ]+$/, '')}…`;
    ctx.fillText(value, x, y + index * (fontSize + 5));
  });
}

function wrapCanvasText(ctx, text, maxWidth, font) {
  ctx.font = font;
  const words = String(text || '—').split(/\s+/),
    lines = [];
  let line = '';
  words.forEach((word) => {
    const candidate = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = word;
    } else line = candidate;
  });
  if (line) lines.push(line);
  return lines.length ? lines : ['—'];
}

function roundRectPath(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function buildPdfFromJpegPages(jpegPages, imageWidth, imageHeight) {
  const encoder = new TextEncoder();
  const objects = [];
  const pageIds = jpegPages.map((_, index) => 3 + index * 3);
  const imageIds = jpegPages.map((_, index) => 4 + index * 3);
  const contentIds = jpegPages.map((_, index) => 5 + index * 3);
  objects[1] = encoder.encode('<< /Type /Catalog /Pages 2 0 R >>');
  objects[2] = encoder.encode(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`
  );
  jpegPages.forEach((jpeg, index) => {
    const pageId = pageIds[index];
    const imageId = imageIds[index];
    const contentId = contentIds[index];
    objects[pageId] = encoder.encode(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 841.89 595.28] /Resources << /XObject << /Im${index + 1} ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    const imageHeader = encoder.encode(
      `<< /Type /XObject /Subtype /Image /Width ${imageWidth} /Height ${imageHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`
    );
    const imageFooter = encoder.encode('\nendstream');
    objects[imageId] = concatUint8Arrays([imageHeader, jpeg, imageFooter]);
    const content = encoder.encode(`q\n841.89 0 0 595.28 0 0 cm\n/Im${index + 1} Do\nQ\n`);
    objects[contentId] = concatUint8Arrays([
      encoder.encode(`<< /Length ${content.length} >>\nstream\n`),
      content,
      encoder.encode('endstream'),
    ]);
  });

  const header = encoder.encode('%PDF-1.4\n%âãÏÓ\n');
  const parts = [header];
  const offsets = [0];
  let offset = header.length;
  for (let id = 1; id < objects.length; id += 1) {
    const body = objects[id];
    if (!body) continue;
    offsets[id] = offset;
    const objectBytes = concatUint8Arrays([
      encoder.encode(`${id} 0 obj\n`),
      body,
      encoder.encode('\nendobj\n'),
    ]);
    parts.push(objectBytes);
    offset += objectBytes.length;
  }
  const xrefOffset = offset;
  const maxId = objects.length - 1;
  let xref = `xref\n0 ${maxId + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= maxId; id += 1)
    xref += `${String(offsets[id] || 0).padStart(10, '0')} 00000 n \n`;
  xref += `trailer\n<< /Size ${maxId + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  parts.push(encoder.encode(xref));
  return new Blob(parts, { type: 'application/pdf' });
}

function exportWord() {
  const config = getReportConfiguration();
  if (!config) return false;
  try {
    const blob = createDocxBlobForConfig(config);
    downloadBlob(
      `dzienniczek-raport-${getReportFilenameScope(config)}-${localDateISO()}.docx`,
      blob
    );
    showToast('Pobrano prawidłowy dokument Word .docx.', 'success');
    return true;
  } catch (error) {
    console.error('Nie udało się utworzyć DOCX:', error);
    showToast('Nie udało się utworzyć dokumentu Word.', 'error');
    return false;
  }
}

function createDocxBlobForConfig(config) {
  const files = [
    [
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
    ],
    [
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`,
    ],
    [
      'word/_rels/document.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ],
    [
      'word/styles.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="20"/><w:lang w:val="pl-PL"/></w:rPr></w:style></w:styles>`,
    ],
    ['word/document.xml', buildDocxDocumentXml(config)],
    [
      'docProps/core.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>Dzienniczek Hormonu — ${escapeXml(config.scopeLabel)}</dc:title><dc:creator>Dzienniczek Hormonu</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:created></cp:coreProperties>`,
    ],
    [
      'docProps/app.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Dzienniczek Hormonu</Application></Properties>`,
    ],
  ];
  return new Blob([buildStoredZip(files)], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

function buildDocxDoctorProfileSection(config) {
  const profile = getDoctorReportProfile(config);
  if (!profile) return '';
  const measurementLines = profile.measurements
    .slice(0, 10)
    .map(
      (measurement) =>
        `${formatDateShort(measurement.date)} — ${measurement.heightCm ? `${formatDose(measurement.heightCm)} cm` : 'wzrost —'}, ${measurement.weightKg ? `${formatDose(measurement.weightKg)} kg` : 'masa —'}${measurement.note ? ` — ${measurement.note}` : ''}`
    );
  const doseLines = profile.doseHistory
    .slice(0, 10)
    .map(
      (change) =>
        `${formatDateShort(change.date)} — ${formatDose(change.dose)} ${change.unit}${change.note ? ` — ${change.note}` : ''}`
    );
  return [
    docxParagraph('Dane profilu i leczenia', true, 26),
    ...getDoctorReportLines(profile).map((line) => docxParagraph(line, false, 18)),
    docxParagraph('Ostatnie pomiary', true, 22),
    ...(measurementLines.length
      ? measurementLines.map((line) => docxParagraph(line, false, 18))
      : [docxParagraph('Brak pomiarów.', false, 18)]),
    docxParagraph('Historia zmian dawki', true, 22),
    ...(doseLines.length
      ? doseLines.map((line) => docxParagraph(line, false, 18))
      : [docxParagraph('Brak zapisanych zmian dawki.', false, 18)]),
  ].join('');
}

function buildDocxDocumentXml(config) {
  const columns = getReportColumns(config);
  const rows = [
    columns.map((column) => column.label),
    ...config.records.map((record) =>
      columns.map((column) => getReportRecordValue(record, column.key))
    ),
  ];
  const tableRows = config.records.length
    ? rows
        .map(
          (row, rowIndex) =>
            `<w:tr>${row.map((cell) => docxCell(cell, rowIndex === 0)).join('')}</w:tr>`
        )
        .join('')
    : `<w:tr>${docxCell('Brak wpisów.', false)}</w:tr>`;
  const generated = new Intl.DateTimeFormat('pl-PL', {
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(new Date());
  const fourth = getReportFourthSummary(config);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
      ${docxParagraph(`Dzienniczek Hormonu — ${config.scopeLabel}`, true, 32)}
      ${docxParagraph(`Raport dla: ${config.scopeLabel}`, false, 18)}
      ${docxParagraph(`Raport wygenerowano: ${generated}`, false, 18)}
      ${docxParagraph(`Zakres wpisów: ${config.periodText}`, false, 18)}
      ${buildDocxDoctorProfileSection(config)}
      ${docxParagraph(`Liczba wpisów: ${config.records.length}. Podano: ${config.records.filter(({ entry }) => entry.status === 'given').length}. Pominięto: ${config.records.filter(({ entry }) => entry.status === 'skipped').length}.`, false, 20)}
      ${docxParagraph(`${fourth.number} — ${fourth.text}`, false, 20)}
      <w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="B7C9D6"/><w:left w:val="single" w:sz="4" w:color="B7C9D6"/><w:bottom w:val="single" w:sz="4" w:color="B7C9D6"/><w:right w:val="single" w:sz="4" w:color="B7C9D6"/><w:insideH w:val="single" w:sz="4" w:color="D8E3EA"/><w:insideV w:val="single" w:sz="4" w:color="D8E3EA"/></w:tblBorders></w:tblPr>${tableRows}</w:tbl>
      ${docxParagraph('Aplikacja nie dobiera dawki i nie zastępuje zaleceń lekarza.', false, 18)}
      <w:sectPr><w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/></w:sectPr>
      </w:body></w:document>`;
}

function docxParagraph(text, bold = false, size = 20) {
  return `<w:p><w:r><w:rPr>${bold ? '<w:b/>' : ''}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

function docxCell(text, bold = false) {
  return `<w:tc><w:tcPr><w:tcMar><w:top w:w="90" w:type="dxa"/><w:left w:w="90" w:type="dxa"/><w:bottom w:w="90" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tcMar></w:tcPr>${docxParagraph(String(text), bold, 18)}</w:tc>`;
}

function escapeXml(value) {
  return String(value ?? '').replace(
    /[<>&"']/g,
    (character) =>
      ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[character]
  );
}

function buildStoredZip(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  files.forEach(([name, content]) => {
    const nameBytes = encoder.encode(name);
    const dataBytes = typeof content === 'string' ? encoder.encode(content) : content;
    const crc = crc32(dataBytes);
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(localHeader.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, 0, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, dataBytes.length, true);
    localView.setUint32(22, dataBytes.length, true);
    localView.setUint16(26, nameBytes.length, true);
    localHeader.set(nameBytes, 30);
    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, dataBytes.length, true);
    centralView.setUint32(24, dataBytes.length, true);
    centralView.setUint16(28, nameBytes.length, true);
    centralView.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  });

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  return concatUint8Arrays([...localParts, ...centralParts, end]);
}

function concatUint8Arrays(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  parts.forEach((part) => {
    result.set(part, offset);
    offset += part.length;
  });
  return result;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
async function exportJson() {
  await exportBackupScope('all');
}

async function exportActiveProfileJson() {
  await exportBackupScope('profile');
}

async function exportBackupScope(scope = 'all') {
  try {
    const password = String(el['backup-password']?.value || '');
    const confirmation = String(el['backup-password-confirm']?.value || '');
    validateBackupPassword(password);
    if (password !== confirmation) throw new Error('Wpisane hasła nie są takie same.');
    const activeProfile = getActiveProfile();
    const payload = createBackupPayload(scope, activeProfile.id);
    const encrypted = await encryptBackupPayload(payload, password);
    const filename =
      scope === 'profile'
        ? `dzienniczek-profil-${safeFilenamePart(activeProfile.name)}-${localDateISO()}.ghbackup`
        : `dzienniczek-kopia-${localDateISO()}.ghbackup`;
    await downloadFile(filename, JSON.stringify(encrypted, null, 2), 'application/json');
    await flushSecureStorageWrites();
    try {
      localStorage.setItem(BACKUP_REMINDER_KEY, String(Date.now()));
    } catch (error) {
      console.warn(error);
    }
    showToast(
      scope === 'profile'
        ? `Pobrano kopię profilu „${activeProfile.name}”.`
        : 'Pobrano kopię wszystkich profili.',
      'success'
    );
    el['backup-password'].value = '';
    el['backup-password-confirm'].value = '';
  } catch (error) {
    console.error(error);
    showToast(error.message || 'Nie udało się utworzyć kopii zapasowej.', 'error', 7000);
  }
}

function createBackupPayload(scope = 'all', profileId = data.activeProfileId, extra = {}) {
  const exportedAt = new Date().toISOString();
  let backupData;
  let profileDescriptor = null;
  if (scope === 'profile') {
    const profile = getProfileById(profileId);
    if (!profile) throw new Error('Nie znaleziono profilu do eksportu.');
    const profileClone = JSON.parse(JSON.stringify(profile));
    backupData = {
      version: DATA_SCHEMA_VERSION,
      appSettings: { security: defaultSecuritySettings() },
      appMeta: { onboardingCompleted: true },
      activeProfileId: profileClone.id,
      profiles: [profileClone],
    };
    profileDescriptor = { id: profileClone.id, name: profileClone.name };
  } else {
    backupData = JSON.parse(JSON.stringify(data));
  }
  backupData.appSettings = {
    ...(backupData.appSettings || {}),
    security: defaultSecuritySettings(),
  };
  const summary = summarizeBackupData(backupData);
  return {
    application: 'Dzienniczek Hormonu',
    backupFormatVersion: BACKUP_FORMAT_VERSION,
    sourceDataVersion: DATA_SCHEMA_VERSION,
    exportedAt,
    scope: scope === 'profile' ? 'profile' : 'all',
    profile: profileDescriptor,
    summary,
    ...extra,
    data: backupData,
  };
}

function summarizeBackupData(value) {
  const profiles = Array.isArray(value?.profiles) ? value.profiles : [];
  const entries = profiles.flatMap((profile) =>
    Array.isArray(profile.entries) ? profile.entries : []
  );
  const ampoules = profiles.flatMap((profile) =>
    Array.isArray(profile.ampoules) ? profile.ampoules : []
  );
  const dates = entries
    .map((entry) => entry.date)
    .filter(isValidIsoDate)
    .sort();
  return {
    profileCount: profiles.length,
    entryCount: entries.length,
    ampouleCount: ampoules.length,
    firstEntryDate: dates[0] || '',
    lastEntryDate: dates.at(-1) || '',
  };
}

function inspectImportedData(imported) {
  if (!imported || typeof imported !== 'object' || Array.isArray(imported)) {
    throw new Error('Nieprawidłowa struktura pliku.');
  }
  const profiles = Array.isArray(imported.profiles)
    ? imported.profiles
    : Array.isArray(imported.entries)
      ? [{ name: DEFAULT_PROFILE_NAME, entries: imported.entries, ampoules: imported.ampoules }]
      : null;
  if (!profiles) throw new Error('Nieprawidłowa struktura pliku.');
  if (profiles.length === 0) throw new Error('Kopia nie zawiera żadnego profilu.');
  if (profiles.length > MAX_PROFILES)
    throw new Error(`Kopia zawiera więcej niż ${MAX_PROFILES} profili.`);

  const rawProfileIds = new Set();
  const profileNames = [];
  let entryCount = 0;
  let ampouleCount = 0;
  let archivedProfileCount = 0;
  const entryDates = [];

  profiles.forEach((profile, index) => {
    if (
      !profile ||
      typeof profile !== 'object' ||
      Array.isArray(profile) ||
      !Array.isArray(profile.entries)
    ) {
      throw new Error(`Profil ${index + 1} nie zawiera prawidłowej historii.`);
    }
    if (profile.entries.length > 50000)
      throw new Error(`Profil ${index + 1} zawiera zbyt wiele wpisów.`);
    const sanitizedEntries = profile.entries.map(sanitizeEntry).filter(Boolean);
    if (sanitizedEntries.length !== profile.entries.length) {
      throw new Error(`Profil ${index + 1} zawiera nieprawidłowe lub niekompletne wpisy.`);
    }
    const unique = keepOneEntryPerDate(sanitizedEntries);
    if (unique.removedDuplicates > 0) {
      throw new Error(
        `Profil ${index + 1} zawiera więcej niż jeden wpis dla tego samego dnia. Usuń duplikaty przed importem.`
      );
    }

    if (profile.id) {
      const profileId = sanitizeProfileId(profile.id);
      if (!profileId) throw new Error(`Profil ${index + 1} ma nieprawidłowy identyfikator.`);
      if (rawProfileIds.has(profileId))
        throw new Error('Kopia zawiera zduplikowane identyfikatory profili.');
      rawProfileIds.add(profileId);
    }

    const ampouleIds = new Set();
    if (profile.ampoules !== undefined) {
      if (!Array.isArray(profile.ampoules))
        throw new Error(`Profil ${index + 1} ma nieprawidłową listę ampułek.`);
      if (profile.ampoules.length > 10000)
        throw new Error(`Profil ${index + 1} zawiera zbyt wiele ampułek.`);
      profile.ampoules.forEach((ampoule) => {
        const sanitized = sanitizeAmpoule(ampoule);
        if (!sanitized) throw new Error(`Profil ${index + 1} zawiera nieprawidłową ampułkę.`);
        if (ampouleIds.has(sanitized.id))
          throw new Error(`Profil ${index + 1} zawiera zduplikowane identyfikatory ampułek.`);
        ampouleIds.add(sanitized.id);
      });
      ampouleCount += profile.ampoules.length;
    }

    profile.entries.forEach((entry, entryIndex) => {
      const referencedAmpouleId = entry?.ampouleId;
      if (
        referencedAmpouleId === undefined ||
        referencedAmpouleId === null ||
        referencedAmpouleId === ''
      )
        return;
      if (
        typeof referencedAmpouleId !== 'string' ||
        !/^[A-Za-z0-9_-]{1,100}$/.test(referencedAmpouleId)
      ) {
        throw new Error(
          `Profil ${index + 1}, wpis ${entryIndex + 1} ma nieprawidłowe powiązanie z ampułką.`
        );
      }
      if (!ampouleIds.has(referencedAmpouleId)) {
        throw new Error(
          `Profil ${index + 1}, wpis ${entryIndex + 1} wskazuje nieistniejącą ampułkę „${referencedAmpouleId}”.`
        );
      }
    });

    const activeAmpouleId = profile.activeAmpouleId;
    if (activeAmpouleId !== undefined && activeAmpouleId !== null && activeAmpouleId !== '') {
      if (typeof activeAmpouleId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(activeAmpouleId)) {
        throw new Error(`Profil ${index + 1} ma nieprawidłowy identyfikator aktywnej ampułki.`);
      }
      if (!ampouleIds.has(activeAmpouleId)) {
        throw new Error(
          `Profil ${index + 1} wskazuje nieistniejącą aktywną ampułkę „${activeAmpouleId}”.`
        );
      }
    }

    if (profile.injectionOrder !== undefined) {
      if (!Array.isArray(profile.injectionOrder))
        throw new Error(`Profil ${index + 1} ma nieprawidłową kolejność miejsc wkłucia.`);
      if (profile.injectionOrder.length > 100)
        throw new Error(`Profil ${index + 1} ma zbyt długą kolejność miejsc wkłucia.`);
      const invalidOrderItem = profile.injectionOrder.some(
        (item) =>
          !item ||
          typeof item !== 'object' ||
          !ALLOWED_SIDES.has(item.side) ||
          !ALLOWED_SITES.has(item.site)
      );
      if (invalidOrderItem)
        throw new Error(`Profil ${index + 1} zawiera nieprawidłowe miejsce wkłucia.`);
    }

    if (
      profile.medical !== undefined &&
      (!profile.medical || typeof profile.medical !== 'object' || Array.isArray(profile.medical))
    ) {
      throw new Error(`Profil ${index + 1} ma nieprawidłowe informacje medyczne.`);
    }

    if (profile.measurements !== undefined) {
      if (!Array.isArray(profile.measurements))
        throw new Error(`Profil ${index + 1} ma nieprawidłową listę pomiarów.`);
      if (profile.measurements.length > MAX_PROFILE_MEASUREMENTS)
        throw new Error(`Profil ${index + 1} zawiera zbyt wiele pomiarów.`);
      const measurementIds = new Set();
      const measurementDates = new Set();
      profile.measurements.forEach((measurement) => {
        const sanitized = sanitizeProfileMeasurement(measurement);
        if (!sanitized) throw new Error(`Profil ${index + 1} zawiera nieprawidłowy pomiar.`);
        if (measurementIds.has(sanitized.id) || measurementDates.has(sanitized.date)) {
          throw new Error(`Profil ${index + 1} zawiera zduplikowane pomiary.`);
        }
        measurementIds.add(sanitized.id);
        measurementDates.add(sanitized.date);
      });
    }

    if (profile.doseHistory !== undefined) {
      if (!Array.isArray(profile.doseHistory))
        throw new Error(`Profil ${index + 1} ma nieprawidłową historię dawki.`);
      if (profile.doseHistory.length > MAX_PROFILE_DOSE_CHANGES)
        throw new Error(`Profil ${index + 1} zawiera zbyt wiele zmian dawki.`);
      const doseChangeIds = new Set();
      const doseChangeDates = new Set();
      profile.doseHistory.forEach((change) => {
        const sanitized = sanitizeProfileDoseChange(change);
        if (!sanitized)
          throw new Error(`Profil ${index + 1} zawiera nieprawidłową zmianę dawki.`);
        if (doseChangeIds.has(sanitized.id) || doseChangeDates.has(sanitized.date)) {
          throw new Error(`Profil ${index + 1} zawiera zduplikowane zmiany dawki.`);
        }
        doseChangeIds.add(sanitized.id);
        doseChangeDates.add(sanitized.date);
      });
    }

    entryCount += unique.entries.length;
    entryDates.push(...unique.entries.map((entry) => entry.date));
    if (profile.archivedAt) archivedProfileCount += 1;
    profileNames.push(sanitizeProfileName(profile.name) || `Profil ${index + 1}`);
  });

  entryDates.sort();
  return {
    profileCount: profiles.length,
    entryCount,
    ampouleCount,
    archivedProfileCount,
    profileNames,
    firstEntryDate: entryDates[0] || '',
    lastEntryDate: entryDates.at(-1) || '',
  };
}

function inspectBackupPayload(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error('Plik JSON nie zawiera obiektu danych.');
  const imported = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
  const declaredFormat = Number(parsed.backupFormatVersion || 0);
  const declaredSourceDataVersion = Number(parsed.sourceDataVersion || 0);
  const importedDataVersion = Number(imported.version || 0);
  const sourceDataVersion = declaredSourceDataVersion || importedDataVersion;
  if (Number.isFinite(declaredFormat) && declaredFormat > BACKUP_FORMAT_VERSION) {
    throw new Error(
      `Kopia używa nowszego formatu (${declaredFormat}). Zaktualizuj aplikację przed importem.`
    );
  }
  const newerDataVersion = [declaredSourceDataVersion, importedDataVersion].find(
    (version) => Number.isFinite(version) && version > DATA_SCHEMA_VERSION
  );
  if (newerDataVersion !== undefined) {
    throw new Error(
      `Kopia pochodzi z nowszego schematu danych (${newerDataVersion}). Zaktualizuj aplikację przed importem.`
    );
  }
  const summary = inspectImportedData(imported);
  const normalized = normalizeStoredData(imported);
  const declaredScope = parsed.scope === 'profile' ? 'profile' : 'all';
  const mode = declaredFormat >= 2 && declaredScope === 'profile' ? 'add-profile' : 'replace-all';
  if (mode === 'add-profile' && summary.profileCount !== 1) {
    throw new Error('Kopia pojedynczego profilu musi zawierać dokładnie jeden profil.');
  }
  return {
    parsed,
    imported,
    normalized,
    summary,
    mode,
    sourceDataVersion,
    backupFormatVersion: declaredFormat,
    exportedAt: isValidDateTime(parsed.exportedAt) ? parsed.exportedAt : '',
    legacy: !Array.isArray(imported.profiles) || declaredFormat < BACKUP_FORMAT_VERSION,
  };
}

async function importJson(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  try {
    if (file.size > MAX_BACKUP_FILE_SIZE * 2)
      throw new Error('Plik jest zbyt duży. Maksymalny rozmiar kopii to 20 MB.');
    const text = await file.text();
    const envelopeOrBackup = JSON.parse(text);
    assertSafeJsonValue(envelopeOrBackup);
    const encrypted = isEncryptedBackupEnvelope(envelopeOrBackup);
    if (!encrypted && file.size > MAX_BACKUP_FILE_SIZE) {
      throw new Error('Jawny plik JSON jest zbyt duży. Maksymalny rozmiar to 10 MB.');
    }
    let parsed = envelopeOrBackup;
    if (encrypted) {
      const password = window.prompt(
        'Ta kopia jest zabezpieczona. Podaj hasło użyte przy jej tworzeniu:'
      );
      if (password === null) throw new Error('Anulowano odczyt zaszyfrowanej kopii.');
      if (!password) throw new Error('Nie podano hasła do zabezpieczonej kopii.');
      parsed = await decryptBackupEnvelope(envelopeOrBackup, password);
    }
    assertSafeJsonValue(parsed);
    pendingImportPreview = {
      ...inspectBackupPayload(parsed),
      filename: file.name || (encrypted ? 'kopia.ghbackup' : 'kopia.json'),
      encrypted,
      plainJson: !encrypted,
    };
    renderImportPreview();
  } catch (error) {
    console.error(error);
    pendingImportPreview = null;
    renderImportPreview();
    showToast(`Nie udało się odczytać kopii. ${error.message || ''}`.trim(), 'error', 7000);
  }
}

function renderImportPreview() {
  const container = el['import-preview'];
  if (!container) return;
  if (!pendingImportPreview) {
    container.hidden = true;
    el['import-preview-summary'].textContent = '';
    el['import-preview-profiles'].replaceChildren();
    return;
  }
  const preview = pendingImportPreview;
  const summary = preview.summary;
  const dates = summary.firstEntryDate
    ? `${formatDateShort(summary.firstEntryDate)} – ${formatDateShort(summary.lastEntryDate)}`
    : 'brak wpisów';
  const modeLabel =
    preview.mode === 'add-profile'
      ? 'Profil zostanie dodany do obecnego dzienniczka.'
      : 'Wszystkie obecne profile zostaną zastąpione zawartością kopii.';
  el['import-preview-summary'].innerHTML = `
      <strong>${escapeHtml(preview.filename)}</strong>
      <span>${summary.profileCount} ${plural(summary.profileCount, 'profil', 'profile', 'profili')} · ${summary.entryCount} ${plural(summary.entryCount, 'wpis', 'wpisy', 'wpisów')} · ${summary.ampouleCount} ${plural(summary.ampouleCount, 'ampułka', 'ampułki', 'ampułek')}</span>
      <span>Zakres historii: ${escapeHtml(dates)}</span>
      <span>${preview.legacy ? 'Kopia ze starszej wersji zostanie automatycznie dostosowana.' : 'Kopia jest zgodna z tą wersją aplikacji.'}</span>`;
  el['import-preview-profiles'].innerHTML = summary.profileNames
    .map((name) => `<li>${escapeHtml(name)}</li>`)
    .join('');
  el['import-preview-warning'].textContent = preview.encrypted
    ? `${modeLabel} Kopia została poprawnie odblokowana.`
    : `${modeLabel} To niezabezpieczona kopia ze starszej wersji.`;
  el['import-confirm-button'].textContent =
    preview.mode === 'add-profile' ? 'Dodaj profil' : 'Zastąp wszystkie dane';
  container.hidden = false;
  window.setTimeout(() => el['import-confirm-button']?.focus(), 30);
}

function clearPendingImportPreview() {
  pendingImportPreview = null;
  renderImportPreview();
  el['import-button']?.focus();
}

function saveAutomaticImportBackup(reason = 'przed importem') {
  try {
    const payload = createBackupPayload('all', data.activeProfileId, {
      automatic: true,
      reason,
      savedAt: new Date().toISOString(),
    });
    if (!secureStorageSet(AUTO_IMPORT_BACKUP_KEY, JSON.stringify(payload))) {
      throw new Error('Bezpieczny magazyn odrzucił automatyczną kopię.');
    }
    renderAutomaticBackupState();
    return true;
  } catch (error) {
    console.error('Nie udało się utworzyć automatycznej kopii przed importem:', error);
    showToast(
      'Nie można utworzyć automatycznej kopii bezpieczeństwa. Import został przerwany.',
      'error',
      7000
    );
    return false;
  }
}

function readAutomaticImportBackup() {
  const raw = safeStorageGet(AUTO_IMPORT_BACKUP_KEY);
  if (!raw) return null;
  try {
    return { raw, inspection: inspectBackupPayload(JSON.parse(raw)) };
  } catch (error) {
    console.warn('Automatyczna kopia importu jest uszkodzona:', error);
    secureStorageRemove(AUTO_IMPORT_BACKUP_KEY);
    return null;
  }
}

function renderAutomaticBackupState() {
  if (!el['restore-auto-backup-button']) return;
  const stored = readAutomaticImportBackup();
  el['restore-auto-backup-button'].hidden = !stored;
  if (!stored) {
    el['auto-backup-summary'].textContent = 'Brak lokalnej kopii utworzonej przed importem.';
    return;
  }
  const payload = stored.inspection.parsed;
  const savedAt = payload.savedAt || payload.exportedAt;
  const dateLabel = isValidDateTime(savedAt)
    ? new Intl.DateTimeFormat('pl-PL', { dateStyle: 'short', timeStyle: 'short' }).format(
        new Date(savedAt)
      )
    : 'nieznana data';
  el['auto-backup-summary'].textContent = `Ostatnia kopia bezpieczeństwa: ${dateLabel}.`;
}

function createUniqueImportedProfile(profile) {
  const clone = JSON.parse(JSON.stringify(profile));
  const usedIds = new Set(data.profiles.map((item) => item.id));
  const baseId = sanitizeProfileId(clone.id) || `profile-import-${Date.now()}`;
  let id = baseId;
  let suffix = 2;
  while (usedIds.has(id)) id = `${baseId}-${suffix++}`;
  clone.id = id;
  clone.archivedAt = '';
  clone.updatedAt = new Date().toISOString();

  const usedNames = new Set(data.profiles.map((item) => normalizeText(item.name)));
  const baseName = sanitizeProfileName(clone.name) || 'Zaimportowany profil';
  let name = baseName;
  let nameSuffix = 2;
  while (usedNames.has(normalizeText(name))) name = `${baseName} (import ${nameSuffix++})`;
  clone.name = name;
  return normalizeStoredData({
    version: DATA_SCHEMA_VERSION,
    activeProfileId: id,
    profiles: [clone],
  }).data.profiles[0];
}

function applyInspectedImport(preview, { createSafetyBackup = true } = {}) {
  if (!preview) return false;
  if (
    createSafetyBackup &&
    !saveAutomaticImportBackup(
      preview.mode === 'add-profile' ? 'przed dodaniem profilu' : 'przed zastąpieniem danych'
    )
  )
    return false;
  const previousData = data;
  const currentDeviceSecurity = structuredCloneSafe(getSecuritySettings());
  try {
    if (preview.mode === 'add-profile') {
      if (data.profiles.length >= MAX_PROFILES)
        throw new Error(`Osiągnięto limit ${MAX_PROFILES} profili.`);
      const incoming = createUniqueImportedProfile(preview.normalized.data.profiles[0]);
      const next = JSON.parse(JSON.stringify(data));
      next.profiles.push(incoming);
      next.activeProfileId = incoming.id;
      data = attachActiveProfileAliases(normalizeStoredData(next).data);
    } else {
      data = attachActiveProfileAliases(preview.normalized.data);
      data.appSettings.security = currentDeviceSecurity;
      data.meta.onboardingCompleted = true;
    }
    if (!persistData()) {
      data = previousData;
      return false;
    }
    resetQuickDraftForToday();
    calendarProfileScope = data.activeProfileId;
    historyProfileScope = data.activeProfileId;
    reportProfileScope = data.activeProfileId;
    renderAll();
    scheduleDailyReminder();
    syncReminderStateWithServiceWorker();
    showToast(
      preview.mode === 'add-profile'
        ? `Dodano profil „${getActiveProfile().name}”.`
        : preview.normalized.migratedFromLegacy
          ? 'Stara kopia została zaimportowana i przypisana do profilu „Profil 1”.'
          : 'Pełna kopia wszystkich profili została przywrócona.',
      'success',
      6500
    );
    return true;
  } catch (error) {
    data = previousData;
    console.error(error);
    showToast(`Nie udało się przywrócić kopii. ${error.message || ''}`.trim(), 'error', 7000);
    return false;
  }
}

function confirmPendingImport() {
  if (!pendingImportPreview) return;
  const preview = pendingImportPreview;
  const actionText =
    preview.mode === 'add-profile'
      ? `Dodać profil „${preview.summary.profileNames[0]}” do dzienniczka?`
      : `Zastąpić wszystkie obecne dane kopią zawierającą ${preview.summary.profileCount} ${plural(preview.summary.profileCount, 'profil', 'profile', 'profili')}?`;
  if (!window.confirm(actionText)) return;
  if (applyInspectedImport(preview)) {
    pendingImportPreview = null;
    renderImportPreview();
    renderAutomaticBackupState();
  }
}

function restoreAutomaticImportBackup() {
  const stored = readAutomaticImportBackup();
  if (!stored) {
    renderAutomaticBackupState();
    showToast('Brak automatycznej kopii do przywrócenia.');
    return;
  }
  if (!window.confirm('Przywrócić stan aplikacji zapisany automatycznie przed ostatnim importem?'))
    return;
  const preview = {
    ...stored.inspection,
    mode: 'replace-all',
    filename: 'automatyczna kopia bezpieczeństwa',
  };
  if (applyInspectedImport(preview, { createSafetyBackup: false })) {
    secureStorageRemove(AUTO_IMPORT_BACKUP_KEY);
    renderAutomaticBackupState();
    clearPendingImportPreview();
  }
}

function closeBackupPanel() {
  clearPendingImportPreview();
  closeDataDialog(el['backup-dialog']);
}
let setupWizardStep = 0;
let setupImportInspection = null;

function isSetupCompleted() {
  return Boolean(data.meta.setupCompleted);
}

function maybeShowFirstRunSetup() {
  if (isSetupCompleted()) return false;
  window.setTimeout(openSetupWizard, 120);
  return true;
}

function openSetupWizard() {
  setupWizardStep = 0;
  renderSetupWizardStep();
  if (!el['setup-dialog'].open) el['setup-dialog'].showModal();
}

function bindSetupWizardEvents() {
  el['setup-new-button'].addEventListener('click', () => setSetupWizardStep(1));
  el['setup-import-button'].addEventListener('click', () => el['setup-import-file'].click());
  el['setup-import-file'].addEventListener('change', inspectSetupImportFile);
  el['setup-import-confirm'].addEventListener('click', confirmSetupImport);
  el['setup-back-button'].addEventListener('click', () => setSetupWizardStep(setupWizardStep - 1));
  el['setup-next-button'].addEventListener('click', advanceSetupWizard);
  el['setup-form'].addEventListener('submit', finishSetupWizard);
  el['setup-dialog'].addEventListener('cancel', (event) => event.preventDefault());
}

function setSetupWizardStep(step) {
  setupWizardStep = Math.max(0, Math.min(3, Number(step) || 0));
  renderSetupWizardStep();
}

function renderSetupWizardStep() {
  document.querySelectorAll('[data-setup-step]').forEach((panel) => {
    const active = Number(panel.dataset.setupStep) === setupWizardStep;
    panel.hidden = !active;
    panel.classList.toggle('is-active', active);
  });
  const inConfiguration = setupWizardStep > 0;
  el['setup-actions'].hidden = !inConfiguration;
  el['setup-step-label'].textContent = `Krok ${setupWizardStep + 1} z 4`;
  el['setup-progress-fill'].style.width = `${((setupWizardStep + 1) / 4) * 100}%`;
  el['setup-back-button'].hidden = setupWizardStep <= 1;
  el['setup-next-button'].hidden = setupWizardStep === 3;
  el['setup-finish-button'].hidden = setupWizardStep !== 3;
  window.setTimeout(() => {
    document
      .querySelector(`[data-setup-step="${setupWizardStep}"] input:not(.sr-only), [data-setup-step="${setupWizardStep}"] button`)
      ?.focus({ preventScroll: true });
  }, 30);
}

function validateCurrentSetupStep() {
  if (setupWizardStep === 1) {
    const name = sanitizeProfileName(el['setup-profile-name'].value);
    if (!name) {
      showToast('Podaj nazwę profilu.', 'error');
      el['setup-profile-name'].focus();
      return false;
    }
  }
  if (setupWizardStep === 2) {
    if (!normalizeDose(el['setup-dose'].value)) {
      showToast('Podaj prawidłową dawkę.', 'error');
      el['setup-dose'].focus();
      return false;
    }
    if (!isValidTime(el['setup-time'].value)) {
      showToast('Podaj prawidłową godzinę podania.', 'error');
      return false;
    }
  }
  return true;
}

function advanceSetupWizard() {
  if (!validateCurrentSetupStep()) return;
  setSetupWizardStep(setupWizardStep + 1);
}

async function inspectSetupImportFile(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  try {
    if (file.size > MAX_BACKUP_FILE_SIZE * 2) throw new Error('Plik przekracza limit 20 MB.');
    let parsed = JSON.parse(await file.text());
    assertSafeJsonValue(parsed);
    const encrypted = isEncryptedBackupEnvelope(parsed);
    if (encrypted) {
      const password = window.prompt('Podaj hasło do zabezpieczonej kopii:');
      if (!password) throw new Error('Nie podano hasła do kopii.');
      parsed = await decryptBackupEnvelope(parsed, password);
    }
    setupImportInspection = {
      ...inspectBackupPayload(parsed),
      filename: file.name || 'kopia.json',
      encrypted,
    };
    const summary = setupImportInspection.summary;
    el['setup-import-name'].textContent = setupImportInspection.filename;
    el['setup-import-summary'].textContent = `${summary.profileCount} ${plural(summary.profileCount, 'profil', 'profile', 'profili')} · ${summary.entryCount} ${plural(summary.entryCount, 'wpis', 'wpisy', 'wpisów')}`;
    el['setup-import-preview'].hidden = false;
  } catch (error) {
    setupImportInspection = null;
    el['setup-import-preview'].hidden = true;
    showToast(`Nie udało się odczytać kopii. ${error.message || ''}`.trim(), 'error', 7000);
  }
}

function confirmSetupImport() {
  if (!setupImportInspection) return;
  setupImportInspection.mode = 'replace-all';
  if (!applyInspectedImport(setupImportInspection)) return;
  data.meta.setupCompleted = true;
  data.meta.onboardingCompleted = true;
  if (!persistData()) return;
  setupImportInspection = null;
  el['setup-dialog'].close();
  renderAll();
  showToast('Dane i historia zostały przeniesione. Wszystko jest gotowe.', 'success', 6500);
  maybeShowFirstRunPermissions();
}

function finishSetupWizard(event) {
  event.preventDefault();
  const name = sanitizeProfileName(el['setup-profile-name'].value);
  const dose = normalizeDose(el['setup-dose'].value);
  const unit = ALLOWED_UNITS.has(el['setup-unit'].value) ? el['setup-unit'].value : 'mg';
  const time = isValidTime(el['setup-time'].value) ? el['setup-time'].value : '20:00';
  const count = normalizeAmpouleDoseCount(el['setup-dose-count'].value, 0);
  const reminderTime = isValidTime(el['setup-reminder-time'].value)
    ? el['setup-reminder-time'].value
    : '21:00';
  if (!name || !dose || !count) {
    showToast('Uzupełnij wymagane ustawienia.', 'error');
    return;
  }

  const profile = getActiveProfile();
  profile.name = name;
  profile.icon = el['setup-type-child'].checked ? '🧒' : '🙂';
  profile.settings.defaultDose = dose;
  profile.settings.unit = unit;
  profile.settings.defaultTime = time;
  profile.settings.ampouleStartDate = localDateISO();
  profile.settings.ampouleDoseCount = count;
  profile.settings.reminderEnabled = el['setup-reminder-enabled'].checked;
  profile.settings.reminderTime = reminderTime;
  const volumeMl = decimalToNumber(profile.settings.ampouleVolumeMl) || 10;
  const doseMl = decimalToNumber(profile.settings.ampouleDoseMl) || volumeMl / count;
  const ampoule = createAmpouleRecord({
    number: profile.settings.ampouleStartNumber,
    startDate: localDateISO(),
    volumeMl,
    doseMl,
    targetDoseCount: count,
    status: 'active',
  });
  profile.ampoules = [ampoule];
  profile.activeAmpouleId = ampoule.id;
  data.appSettings.appearance.theme = 'elegant';
  data.meta.setupCompleted = true;
  if (!persistData()) return;
  applyThemePreference('elegant');
  resetQuickDraftForToday();
  el['setup-dialog'].close();
  renderAll();
  scheduleDailyReminder();
  showToast('Dzienniczek jest gotowy. Możesz zapisać pierwsze podanie.', 'success', 6500);
  maybeShowFirstRunPermissions();
}

function exportCsv() {
  const config = getReportConfiguration();
  if (!config) return false;
  const columns = getReportColumns(config);
  const header = columns.map((column) => column.label);
  const rows = config.records.map((record) =>
    columns.map((column) => getReportRecordValue(record, column.key))
  );
  const csv = '\uFEFF' + [header, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n');
  downloadFile(
    `dzienniczek-historia-${getReportFilenameScope(config)}-${localDateISO()}.csv`,
    csv,
    'text/csv;charset=utf-8'
  );
  showToast('Pobrano historię CSV.', 'success');
  return true;
}

function clearAllEntries() {
  if (!data.entries.length) {
    showToast('Historia jest już pusta.');
    return;
  }
  if (
    !window.confirm(
      `Usunąć wszystkie wpisy profilu „${getActiveProfile().name}”? Dane innych profili pozostaną bez zmian. Tej operacji nie można cofnąć.`
    )
  )
    return;
  const previousEntries = data.entries;
  data.entries = [];
  reconcileAmpouleStatuses();
  if (!persistData()) {
    data.entries = previousEntries;
    return;
  }
  resetQuickDraftForToday();
  renderAll();
  showToast(`Usunięto wszystkie wpisy profilu ${getActiveProfile().name}.`, 'success');
}

function maybeScheduleBackupReminder() {
  let lastReminder;
  try {
    lastReminder = Number(localStorage.getItem(BACKUP_REMINDER_KEY) || 0);
  } catch (error) {
    console.warn(error);
    return;
  }

  const now = Date.now();
  if (!Number.isFinite(lastReminder) || lastReminder <= 0) {
    try {
      localStorage.setItem(BACKUP_REMINDER_KEY, String(now));
    } catch (error) {
      console.warn(error);
    }
    return;
  }
  if (now - lastReminder < BACKUP_REMINDER_INTERVAL_MS) return;

  try {
    localStorage.setItem(BACKUP_REMINDER_KEY, String(now));
  } catch (error) {
    console.warn(error);
  }
  window.setTimeout(() => {
    const accepted = window.confirm(
      'Minęły 3 dni od ostatniego przypomnienia o kopii zapasowej. Czy pobrać teraz pełną kopię danych?'
    );
    if (accepted) exportJson();
    else showToast('Przypomnę ponownie za 3 dni.', 'success');
  }, 1200);
}
function isPermissionsOnboardingCompleted() {
  try {
    return (
      localStorage.getItem(PERMISSIONS_ONBOARDING_STORAGE_KEY) === PERMISSIONS_ONBOARDING_REVISION
    );
  } catch {
    return Boolean(data.meta.onboardingCompleted);
  }
}

function markPermissionsOnboardingCompleted() {
  try {
    localStorage.setItem(PERMISSIONS_ONBOARDING_STORAGE_KEY, PERMISSIONS_ONBOARDING_REVISION);
  } catch {}
}

function maybeShowFirstRunPermissions() {
  if (!isSetupCompleted()) return;
  if (isPermissionsOnboardingCompleted()) return;
  window.setTimeout(() => {
    openPermissionsDialog().catch((error) => {
      console.warn('Nie udało się otworzyć konfiguracji zgód:', error);
    });
  }, 180);
}

async function openPermissionsDialog() {
  await updatePermissionStatuses();
  if (!el['permissions-dialog'].open) el['permissions-dialog'].showModal();
}

function closePermissionsDialog() {
  const dialog = el['permissions-dialog'];
  if (!dialog?.open) return;
  try {
    dialog.close();
  } catch (error) {
    console.warn('Nie udało się standardowo zamknąć okna zgód:', error);
    dialog.removeAttribute('open');
  }
}

function completePermissionsOnboarding({ skipped = false, silent = false } = {}) {
  data.meta.onboardingCompleted = true;

  // Zamknięcie pierwszego uruchomienia nie może zależeć od działania magazynu Androida.
  // Najpierw zapisujemy lekki znacznik i zdejmujemy modal, a dane medyczne zapisujemy osobno.
  markPermissionsOnboardingCompleted();
  closePermissionsDialog();

  const saved = persistData();
  if (!saved) {
    console.warn('Stan konfiguracji zgód nie został zapisany w głównym magazynie.');
  }

  if (!skipped) scheduleDailyReminder();
  if (!silent) {
    showToast(
      skipped
        ? 'Pominięto konfigurację zgód. Możesz wrócić do niej w ustawieniach.'
        : 'Ustawienia zgód zostały zapisane.',
      'success'
    );
    finishFirstRunAndOfferPwaInstall();
  }
  return saved;
}

function finishPermissionsOnboarding() {
  return completePermissionsOnboarding();
}

function skipPermissionsOnboarding(options = {}) {
  return completePermissionsOnboarding({
    skipped: true,
    silent: Boolean(options?.silent),
  });
}

async function requestMicrophonePermission() {
  let state;
  try {
    if (
      isNativeAndroidApp() &&
      typeof window.NativeBridge?.requestMicrophonePermission === 'function'
    ) {
      state = await window.NativeBridge.requestMicrophonePermission();
    } else {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      state = 'granted';
    }
    if (state !== 'granted')
      throw Object.assign(new Error('permission_denied'), { name: 'NotAllowedError' });
    showToast('Dostęp do mikrofonu został przyznany.', 'success');
  } catch (error) {
    console.warn('Błąd dostępu do mikrofonu:', error);
    const denied = ['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(
      String(error?.name || '')
    );
    state = denied ? 'denied' : 'unsupported';
    showToast(
      denied
        ? 'Dostęp do mikrofonu został zablokowany. Spróbuj ponownie albo włącz go w ustawieniach systemu.'
        : 'Mikrofon nie jest dostępny w tej przeglądarce lub urządzeniu.',
      'error'
    );
  }
  await updatePermissionStatuses({ microphone: state });
  return state;
}

async function requestNotificationPermission() {
  let state;
  try {
    if (isNativeAndroidApp()) {
      state = await window.NativeBridge.requestNotificationPermission();
    } else {
      if (!('Notification' in window)) throw new Error('unsupported');
      state =
        Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    }
    if (state === 'granted') {
      showToast('Powiadomienia zostały włączone.', 'success');
      await registerPeriodicReminder();
      scheduleDailyReminder();
      checkReminderDue();
    } else {
      showToast('Powiadomienia nie zostały włączone.', 'error');
    }
  } catch (error) {
    console.warn(error);
    state = 'unsupported';
    showToast(
      isNativeAndroidApp()
        ? 'Android nie udostępnił powiadomień.'
        : 'Ta przeglądarka nie obsługuje powiadomień.',
      'error'
    );
  }
  await updatePermissionStatuses({ notification: state });
  await refreshReminderDiagnostics({ resync: state === 'granted' });
  return state;
}

async function requestPersistentStorage() {
  let state;
  try {
    if (isNativeAndroidApp()) {
      state = 'granted';
      showToast('Dane są przechowywane w pamięci aplikacji Android.', 'success');
      await updatePermissionStatuses({ storage: state });
      return state;
    }
    if (!navigator.storage?.persist) throw new Error('unsupported');
    state = (await navigator.storage.persist()) ? 'granted' : 'denied';
    showToast(
      state === 'granted'
        ? 'Włączono trwałe przechowywanie danych.'
        : 'Przeglądarka nie przyznała trwałego przechowywania.',
      state === 'granted' ? 'success' : 'error'
    );
  } catch {
    state = 'unsupported';
    showToast('Trwałe przechowywanie nie jest obsługiwane.', 'error');
  }
  await updatePermissionStatuses({ storage: state });
  return state;
}

async function readMicrophonePermission() {
  try {
    if (isNativeAndroidApp() && typeof window.NativeBridge?.microphonePermission === 'function') {
      return await window.NativeBridge.microphonePermission();
    }
    if (!navigator.permissions?.query)
      return navigator.mediaDevices?.getUserMedia ? 'prompt' : 'unsupported';
    const result = await navigator.permissions.query({ name: 'microphone' });
    return result.state;
  } catch {
    return navigator.mediaDevices?.getUserMedia ? 'prompt' : 'unsupported';
  }
}

async function readStoragePermission() {
  try {
    if (isNativeAndroidApp()) return 'granted';
    if (!navigator.storage?.persisted) return 'unsupported';
    return (await navigator.storage.persisted()) ? 'granted' : 'prompt';
  } catch {
    return 'unsupported';
  }
}

function permissionText(state) {
  return (
    {
      granted: 'Zezwolono',
      denied: 'Zablokowano',
      prompt: 'Wymaga zgody',
      default: 'Wymaga zgody',
      unsupported: 'Brak obsługi',
    }[state] || 'Nie sprawdzono'
  );
}

function setPermissionLabel(node, state) {
  if (!node) return;
  node.textContent = permissionText(state);
  node.dataset.state = state;
}

async function updatePermissionStatuses(overrides = {}) {
  const microphone = overrides.microphone || (await readMicrophonePermission());
  const notification =
    overrides.notification ||
    (isNativeAndroidApp()
      ? await window.NativeBridge.notificationPermission()
      : 'Notification' in window
        ? Notification.permission
        : 'unsupported');
  const storage = overrides.storage || (await readStoragePermission());
  [el['permission-microphone-status'], el['microphone-permission-settings']].forEach((node) =>
    setPermissionLabel(node, microphone)
  );
  [
    el['permission-notification-status'],
    el['notification-permission-settings'],
    el['notification-permission-status'],
  ].forEach((node) => setPermissionLabel(node, notification));
  [el['permission-storage-status'], el['storage-permission-settings']].forEach((node) =>
    setPermissionLabel(node, storage)
  );
  if (el['request-notification-button'])
    el['request-notification-button'].disabled =
      notification === 'granted' || notification === 'unsupported';
  if (el['test-notification-button'])
    el['test-notification-button'].disabled = notification !== 'granted';
  if (el['permission-microphone-button'])
    el['permission-microphone-button'].disabled =
      microphone === 'granted' || microphone === 'unsupported';
  if (el['permission-notification-button'])
    el['permission-notification-button'].disabled =
      notification === 'granted' || notification === 'unsupported';
  if (el['permission-storage-button'])
    el['permission-storage-button'].disabled = storage === 'granted' || storage === 'unsupported';
  refreshReminderDiagnostics();
}

function getProfileTodayEntry(profile, date = localDateISO()) {
  return Array.isArray(profile?.entries)
    ? profile.entries.find((entry) => entry.date === date) || null
    : null;
}

function todayHasEntry(profile = getActiveProfile(), date = localDateISO()) {
  return Boolean(getProfileTodayEntry(profile, date));
}

function getProfileAmpouleReminderText(profile) {
  if (!profile || !Array.isArray(profile.ampoules)) return '';
  const ampoule = profile.ampoules.find(
    (item) => item.id === profile.activeAmpouleId && item.status !== 'finished'
  );
  if (!ampoule) return '';
  const fallbackDoseMl = decimalToNumber(ampoule.doseMl);
  const usedMl = (profile.entries || [])
    .filter((entry) => entry.status === 'given' && entry.ampouleId === ampoule.id)
    .reduce((sum, entry) => sum + getEntryAmpouleDoseMl(entry, fallbackDoseMl), 0);
  const remainingBefore = Math.max(0, decimalToNumber(ampoule.volumeMl) - usedMl);
  const plannedDoseMl =
    profile.settings.unit === 'ml'
      ? decimalToNumber(profile.settings.defaultDose)
      : decimalToNumber(profile.settings.ampouleDoseMl) || fallbackDoseMl;
  if (!plannedDoseMl) return '';
  const remainingAfter = Math.max(0, remainingBefore - plannedDoseMl);
  const maxOpenDays = Number(profile.settings.ampouleMaxOpenDays) || 0;
  const startDate = isValidIsoDate(ampoule.startDate) ? parseISODate(ampoule.startDate) : null;
  const today = parseISODate(localDateISO());
  const openDays = startDate
    ? Math.max(1, Math.floor((today.getTime() - startDate.getTime()) / 86400000) + 1)
    : 0;
  if (maxOpenDays && openDays > maxOpenDays) {
    return `Ampułka ${ampoule.number} jest otwarta ${openDays} dni i przekroczyła ustawiony limit ${maxOpenDays} dni.`;
  }
  if (remainingBefore + 0.000001 < plannedDoseMl) {
    return `W ampułce ${ampoule.number} zostało około ${formatMl(remainingBefore)} ml — za mało na pełną dawkę.`;
  }
  const dosesLeft = Math.floor((remainingAfter + 0.000001) / plannedDoseMl);
  return `Po dawce zostanie około ${formatMl(remainingAfter)} ml w ampułce ${ampoule.number}, czyli około ${dosesLeft} ${plural(dosesLeft, 'pełna dawka', 'pełne dawki', 'pełnych dawek')}.`;
}

function reminderBody(profile = getActiveProfile()) {
  const suggestion = getSuggestedPlaceForProfile(profile);
  const ampouleText = getProfileAmpouleReminderText(profile);
  const placeText =
    suggestion.side && suggestion.site
      ? `dzisiaj ${formatPlace(suggestion.side, suggestion.site)}`
      : 'brak aktywnego miejsca wkłucia — otwórz ustawienia kolejności';
  return `${profile.name}: ${placeText}. Dawka: ${formatDose(profile.settings.defaultDose)} ${profile.settings.unit}.${ampouleText ? ` ${ampouleText}` : ''}`;
}

function buildReminderState(profile, today = localDateISO()) {
  const suggestion = getSuggestedPlaceForProfile(profile);
  return {
    profileId: profile.id,
    profileName: profile.name,
    enabled: Boolean(profile.settings.reminderEnabled),
    time: profile.settings.reminderTime || '21:00',
    lastReminderDate: profile.meta.lastReminderDate || '',
    today,
    todayHasEntry: todayHasEntry(profile, today),
    body: reminderBody(profile),
    url: './#today',
    suggestion:
      suggestion.side && suggestion.site ? formatPlace(suggestion.side, suggestion.site) : '',
  };
}

function buildReminderStates() {
  const today = localDateISO();
  return getAvailableProfiles().map((profile) => buildReminderState(profile, today));
}

async function showReminderNotification({ test = false, profile = getActiveProfile() } = {}) {
  if (!profile) return false;
  if (isNativeAndroidApp()) {
    const permission = await window.NativeBridge.notificationPermission();
    if (permission !== 'granted') return false;
    return window.NativeBridge.showNotification({
      title: test ? `Test przypomnienia — ${profile.name}` : `Czas na zastrzyk — ${profile.name}`,
      body: reminderBody(profile),
      profileId: profile.id,
      test,
    });
  }
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  const lockKey = String(profile.id || '');
  if (!test && lockKey && reminderInFlightProfiles.has(lockKey)) return false;
  if (!test && lockKey) reminderInFlightProfiles.add(lockKey);
  try {
    let registration = serviceWorkerRegistration;
    if (!registration && 'serviceWorker' in navigator) {
      try {
        registration = await navigator.serviceWorker.ready;
      } catch {
        registration = null;
      }
    }
    const title = test
      ? `Test przypomnienia — ${profile.name}`
      : `Czas na zastrzyk — ${profile.name}`;
    const options = {
      body: reminderBody(profile),
      icon: './icon-192.png',
      badge: './icon-192.png',
      tag: test ? `gh-reminder-test-${profile.id}` : `gh-reminder-${profile.id}-${localDateISO()}`,
      renotify: false,
      requireInteraction: false,
      data: { url: './#today', profileId: profile.id },
    };
    if (registration?.showNotification) await registration.showNotification(title, options);
    else new Notification(title, options);
    if (!test) {
      profile.meta.lastReminderDate = localDateISO();
      persistData({ notifyError: false });
    }
    return true;
  } finally {
    if (!test && lockKey) reminderInFlightProfiles.delete(lockKey);
  }
}

async function testReminderNotification() {
  try {
    const currentPermission = isNativeAndroidApp()
      ? await window.NativeBridge.notificationPermission()
      : 'Notification' in window
        ? Notification.permission
        : 'unsupported';
    if (currentPermission !== 'granted') {
      const permission = await requestNotificationPermission();
      if (permission !== 'granted') return false;
    }
    const shown = await showReminderNotification({ test: true, profile: getActiveProfile() });
    if (!shown) {
      showToast(
        'System nie potwierdził wyświetlenia testu. Sprawdź diagnostykę przypomnień.',
        'error'
      );
      await refreshReminderDiagnostics();
      return false;
    }
    showToast(
      `Wysłano testowe powiadomienie dla profilu ${getActiveProfile().name}.`,
      'success'
    );
    await refreshReminderDiagnostics();
    return true;
  } catch (error) {
    console.warn('Nie udało się wysłać testowego powiadomienia:', error);
    showToast('Testowe powiadomienie nie zostało wysłane.', 'error');
    await refreshReminderDiagnostics();
    return false;
  }
}

function setReminderDiagnostic(node, text, state = 'neutral') {
  if (!node) return;
  node.textContent = text;
  node.dataset.state = state;
}

function formatReminderDiagnosticDate(value) {
  const timestamp = Number(value) || 0;
  if (!timestamp) return 'Brak zaplanowanego alarmu';
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return 'Nieznany termin';
  return new Intl.DateTimeFormat('pl-PL', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

async function readReminderDiagnostics() {
  const profiles = getAvailableProfiles();
  const enabledProfiles = profiles.filter((profile) => profile.settings.reminderEnabled);
  if (isNativeAndroidApp() && typeof window.NativeBridge?.notificationDiagnostics === 'function') {
    const native = await window.NativeBridge.notificationDiagnostics();
    return {
      platform: 'android',
      notificationPermission: String(native?.notificationPermission || 'denied'),
      notificationsEnabled: Boolean(native?.notificationsEnabled),
      channelEnabled: native?.channelEnabled !== false,
      exactAlarmPermission: String(native?.exactAlarmPermission || 'denied'),
      configuredProfiles: Number(native?.configuredProfiles) || enabledProfiles.length,
      scheduledProfiles: Number(native?.scheduledProfiles) || 0,
      nextTriggerAt: Number(native?.nextTriggerAt) || 0,
      scheduleMode: String(native?.scheduleMode || 'none'),
      androidApi: Number(native?.androidApi) || 0,
    };
  }

  const permission = 'Notification' in window ? Notification.permission : 'unsupported';
  const nextTriggerAt = enabledProfiles.reduce((next, profile) => {
    const candidate = getNextReminderTarget(profile).getTime();
    return !next || candidate < next ? candidate : next;
  }, 0);
  return {
    platform: 'web',
    notificationPermission: permission,
    notificationsEnabled: permission === 'granted',
    channelEnabled: true,
    exactAlarmPermission: 'unsupported',
    configuredProfiles: enabledProfiles.length,
    scheduledProfiles: permission === 'granted' ? enabledProfiles.length : 0,
    nextTriggerAt: permission === 'granted' ? nextTriggerAt : 0,
    scheduleMode: enabledProfiles.length && permission === 'granted' ? 'browser' : 'none',
    androidApi: 0,
  };
}

let reminderDiagnosticsRevision = 0;

async function refreshReminderDiagnostics({ announce = false, resync = false } = {}) {
  if (!el['reminder-diagnostics-overall']) return null;
  const revision = ++reminderDiagnosticsRevision;
  setReminderDiagnostic(el['reminder-diagnostics-overall'], 'Sprawdzanie…', 'checking');
  try {
    if (resync) await syncReminderStateWithServiceWorker();
    const diagnostics = await readReminderDiagnostics();
    if (revision !== reminderDiagnosticsRevision) return diagnostics;
    const hasConfiguredReminder = diagnostics.configuredProfiles > 0;
    const permissionGranted = diagnostics.notificationPermission === 'granted';
    const channelReady = diagnostics.platform !== 'android' || diagnostics.channelEnabled;
    const hasScheduledReminder = diagnostics.scheduledProfiles > 0;
    const exactDenied =
      diagnostics.platform === 'android' && diagnostics.exactAlarmPermission === 'denied';
    const usesInexactAlarm =
      diagnostics.platform === 'android' && diagnostics.scheduleMode === 'inexact';

    setReminderDiagnostic(
      el['reminder-diagnostic-permission'],
      permissionGranted ? 'Zezwolono' : permissionText(diagnostics.notificationPermission),
      permissionGranted ? 'ready' : 'error'
    );
    setReminderDiagnostic(
      el['reminder-diagnostic-channel'],
      diagnostics.platform === 'android'
        ? channelReady
          ? 'Włączony'
          : 'Wyłączony w systemie'
        : 'Nie dotyczy PWA',
      channelReady ? 'ready' : 'error'
    );
    setReminderDiagnostic(
      el['reminder-diagnostic-exact-alarm'],
      diagnostics.platform !== 'android'
        ? 'Zależna od przeglądarki'
        : usesInexactAlarm || exactDenied
          ? hasScheduledReminder
            ? 'Przybliżona godzina'
            : 'Brak dostępu'
          : 'Dokładna godzina',
      usesInexactAlarm || exactDenied ? 'warning' : 'ready'
    );
    setReminderDiagnostic(
      el['reminder-diagnostic-next'],
      hasScheduledReminder
        ? formatReminderDiagnosticDate(diagnostics.nextTriggerAt)
        : hasConfiguredReminder
          ? 'Nie zaplanowano'
          : 'Przypomnienia wyłączone',
      hasScheduledReminder ? 'ready' : hasConfiguredReminder ? 'error' : 'neutral'
    );

    let overallState = 'ready';
    let overallText = 'Działa';
    let note = 'Powiadomienia są włączone, a następny alarm został zapisany.';
    if (!hasConfiguredReminder) {
      overallState = 'neutral';
      overallText = 'Wyłączone';
      note = 'Włącz przypomnienie dla profilu i zapisz godzinę.';
    } else if (!permissionGranted || !channelReady) {
      overallState = 'error';
      overallText = 'Nie działa';
      note = !permissionGranted
        ? 'System blokuje powiadomienia. Włącz je, aby przypomnienia mogły się pojawić.'
        : 'Kanał przypomnień jest wyłączony w ustawieniach Androida.';
    } else if (!hasScheduledReminder) {
      overallState = 'error';
      overallText = 'Nie zaplanowano';
      note = 'Ustawienia zapisano, ale system nie potwierdził żadnego przyszłego alarmu.';
    } else if (usesInexactAlarm) {
      overallState = 'warning';
      overallText = 'Możliwe opóźnienie';
      note =
        'Przypomnienie jest zaplanowane w trybie przybliżonym. Android może je opóźnić zależnie od oszczędzania baterii.';
    }
    setReminderDiagnostic(el['reminder-diagnostics-overall'], overallText, overallState);
    el['reminder-diagnostics-note'].textContent = note;
    el['reminder-diagnostics-checked'].textContent =
      `Ostatnie sprawdzenie: ${new Date().toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
    el['open-notification-settings-button'].hidden = diagnostics.platform !== 'android';
    el['request-exact-alarm-button'].hidden =
      diagnostics.platform !== 'android' || diagnostics.exactAlarmPermission === 'granted';
    if (announce) showToast(note, overallState === 'error' ? 'error' : 'success');
    return diagnostics;
  } catch (error) {
    if (revision !== reminderDiagnosticsRevision) return null;
    console.warn('Nie udało się sprawdzić przypomnień:', error);
    setReminderDiagnostic(el['reminder-diagnostics-overall'], 'Błąd kontroli', 'error');
    el['reminder-diagnostics-note'].textContent =
      'Nie udało się odczytać stanu przypomnień. Spróbuj ponownie.';
    if (announce) showToast('Nie udało się sprawdzić przypomnień.', 'error');
    return null;
  }
}

async function openReminderNotificationSettings() {
  try {
    const opened = await window.NativeBridge?.openNotificationSettings?.();
    showToast(
      opened
        ? 'Po zmianie ustawień wróć do aplikacji — diagnostyka odświeży się automatycznie.'
        : 'Otwórz ustawienia powiadomień dla tej aplikacji w ustawieniach systemu.',
      opened ? 'success' : 'error'
    );
  } catch {
    showToast('Nie udało się otworzyć ustawień powiadomień.', 'error');
  }
}

async function requestReminderExactAlarmPermission() {
  if (!isNativeAndroidApp()) {
    showToast('Dokładne alarmy dotyczą aplikacji Android.', 'error');
    return;
  }
  try {
    const current = await window.NativeBridge.exactAlarmPermission();
    if (current === 'granted') {
      showToast('Dokładne alarmy są już włączone.', 'success');
      await refreshReminderDiagnostics({ resync: true });
      return;
    }
    await window.NativeBridge.requestExactAlarmPermission();
    showToast(
      'Włącz „Alarmy i przypomnienia”, a po powrocie aplikacja sprawdzi ustawienie ponownie.',
      'success'
    );
  } catch {
    showToast('Nie udało się otworzyć ustawień dokładnych alarmów.', 'error');
  }
}

async function checkReminderDue(profileId = '') {
  if (isNativeAndroidApp()) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const profiles = profileId
    ? getAvailableProfiles().filter((profile) => profile.id === profileId)
    : getAvailableProfiles();
  const today = localDateISO();
  const time = localTime();
  for (const profile of profiles) {
    if (!profile.settings.reminderEnabled) continue;
    if (todayHasEntry(profile, today) || profile.meta.lastReminderDate === today) continue;
    if (time >= (profile.settings.reminderTime || '21:00')) {
      await showReminderNotification({ profile });
    }
  }
}

function clearReminderTimers() {
  reminderTimers.forEach((timerId) => window.clearTimeout(timerId));
  reminderTimers.clear();
}

function getNextReminderTarget(profile, now = new Date()) {
  const [hour, minute] = (profile.settings.reminderTime || '21:00').split(':').map(Number);
  const target = new Date(now);
  target.setHours(hour, minute, 0, 0);
  const today = localDateISO(now);
  if (target <= now || todayHasEntry(profile, today) || profile.meta.lastReminderDate === today)
    target.setDate(target.getDate() + 1);
  return target;
}

function scheduleProfileReminder(profile, now = new Date()) {
  if (!profile?.id || !profile.settings.reminderEnabled) return;
  const previousTimer = reminderTimers.get(profile.id);
  if (previousTimer) window.clearTimeout(previousTimer);
  const target = getNextReminderTarget(profile, now);
  const delay = Math.max(1000, target.getTime() - now.getTime());
  const timerId = window.setTimeout(
    async () => {
      reminderTimers.delete(profile.id);
      await checkReminderDue(profile.id);
      const currentProfile = getAvailableProfiles().find((item) => item.id === profile.id);
      if (currentProfile?.settings.reminderEnabled) scheduleProfileReminder(currentProfile);
    },
    Math.min(delay, 2147483647)
  );
  reminderTimers.set(profile.id, timerId);
}

function scheduleDailyReminder() {
  clearReminderTimers();
  if (isNativeAndroidApp()) {
    window.NativeBridge.syncDailyReminders(buildReminderStates())
      .then(() => refreshReminderDiagnostics())
      .catch((error) => {
        console.warn('Nie udało się zaplanować natywnych przypomnień:', error);
        refreshReminderDiagnostics();
      });
    return;
  }
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const now = new Date();
  getAvailableProfiles().forEach((profile) => scheduleProfileReminder(profile, now));
}

async function syncReminderStateWithServiceWorker() {
  if (isNativeAndroidApp()) {
    return window.NativeBridge.syncDailyReminders(buildReminderStates()).catch((error) => {
      console.warn('Nie udało się zsynchronizować przypomnień Android:', error);
      return { scheduled: 0, error: 'sync_failed' };
    });
  }
  if (!('serviceWorker' in navigator)) return { scheduled: 0 };
  try {
    const registration = serviceWorkerRegistration || (await navigator.serviceWorker.ready);
    registration.active?.postMessage({
      type: 'REMINDER_STATE',
      payload: { version: 2, profiles: buildReminderStates() },
    });
    return {
      scheduled: getAvailableProfiles().filter((profile) => profile.settings.reminderEnabled).length,
    };
  } catch (error) {
    console.warn('Nie udało się przekazać ustawień przypomnień:', error);
    return { scheduled: 0, error: 'sync_failed' };
  }
}

function mergeReminderStateFromServiceWorker(workerState) {
  const states = Array.isArray(workerState?.profiles)
    ? workerState.profiles
    : workerState?.profileId
      ? [workerState]
      : [];
  let changed = false;
  states.forEach((state) => {
    const profile = getProfileById(state.profileId);
    if (!profile || profile.archivedAt || !isValidIsoDate(state.lastReminderDate)) return;
    if (state.lastReminderDate > (profile.meta.lastReminderDate || '')) {
      profile.meta.lastReminderDate = state.lastReminderDate;
      changed = true;
    }
  });
  if (changed) persistData({ notifyError: false });
  return changed;
}

function applyProfileFromLaunchUrl() {
  try {
    const url = new URL(window.location.href);
    const profileId = sanitizeProfileId(url.searchParams.get('profile'));
    if (!profileId) return false;
    const profile = getProfileById(profileId);
    url.searchParams.delete('profile');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    if (!profile || profile.archivedAt || profile.id === data.activeProfileId) return false;
    const previousId = data.activeProfileId;
    data.activeProfileId = profile.id;
    if (!persistData({ notifyError: false })) {
      data.activeProfileId = previousId;
      return false;
    }
    todayDashboardMode = 'profile';
    return true;
  } catch {
    return false;
  }
}

async function registerPeriodicReminder() {
  if (isNativeAndroidApp()) return;
  if (
    !serviceWorkerRegistration?.periodicSync ||
    !('Notification' in window) ||
    Notification.permission !== 'granted'
  )
    return;
  const hasEnabledReminder = getAvailableProfiles().some(
    (profile) => profile.settings.reminderEnabled
  );
  try {
    if (hasEnabledReminder) {
      await serviceWorkerRegistration.periodicSync.register('daily-injection-reminder', {
        minInterval: 6 * 60 * 60 * 1000,
      });
    } else if (serviceWorkerRegistration.periodicSync.unregister) {
      await serviceWorkerRegistration.periodicSync.unregister('daily-injection-reminder');
    }
  } catch (error) {
    console.info('Okresowa praca w tle nie została przyznana:', error);
  }
}
function configureSpeechRecognition() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    setVoiceUnavailableState();
    return;
  }

  setVoiceReadyState();
  recognition = new SpeechRecognition();
  recognition.lang = 'pl-PL';
  recognition.continuous = false;
  recognition.interimResults = false;
  recognition.maxAlternatives = 3;

  recognition.addEventListener('start', () => {
    isListening = true;
    el['voice-button'].classList.add('is-listening');
    el['voice-button'].setAttribute('aria-pressed', 'true');
    el['voice-button'].querySelector('.voice-button-label').textContent = 'Słucham…';
    announce('Rozpoznawanie głosu uruchomione.');
  });

  recognition.addEventListener('end', () => {
    isListening = false;
    el['voice-button'].classList.remove('is-listening');
    el['voice-button'].setAttribute('aria-pressed', 'false');
    el['voice-button'].querySelector('.voice-button-label').textContent = 'Powiedz miejsce';
  });

  recognition.addEventListener('result', (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript?.trim();
    if (transcript) processVoiceCommand(transcript);
  });

  recognition.addEventListener('error', (event) => {
    const messages = {
      'not-allowed': 'Brak dostępu do mikrofonu. Zezwól przeglądarce na jego użycie.',
      'audio-capture': 'Nie wykryto mikrofonu.',
      'no-speech': 'Nie rozpoznano mowy. Spróbuj ponownie.',
      network: 'Rozpoznawanie głosu wymaga połączenia obsługiwanego przez przeglądarkę.',
    };
    showToast(messages[event.error] || 'Nie udało się rozpoznać polecenia.', 'error');
  });
}

function setVoiceUnavailableState() {
  el['voice-button'].disabled = true;
  el['voice-button'].classList.add('is-unavailable');
  el['voice-button'].querySelector('.voice-button-label').textContent = 'Brak obsługi głosu';
  el['voice-help'].textContent =
    'Ta przeglądarka nie obsługuje rozpoznawania mowy. Wybierz miejsce wkłucia przyciskiem „Miejsce”.';
}

function setVoiceReadyState() {
  el['voice-button'].disabled = false;
  el['voice-button'].classList.remove('is-unavailable');
  el['voice-button'].querySelector('.voice-button-label').textContent = 'Powiedz miejsce';
  el['voice-help'].textContent =
    'Np. „Kasia lewe udo”, „pomiń dawkę Tomkowi”, „zapisz Kasi” albo „historia Tomka”.';
}

function toggleVoiceRecognition() {
  if (!recognition) {
    showToast(
      'Ta przeglądarka nie udostępnia rozpoznawania mowy. Wybierz miejsce ręcznie.',
      'error'
    );
    openPlacePicker();
    return;
  }
  if (isListening) {
    recognition.stop();
    return;
  }
  try {
    recognition.start();
  } catch (error) {
    console.warn(error);
  }
}

function stopVoiceRecognition() {
  if (recognition && isListening) recognition.stop();
}

function voiceProfileVariants(word) {
  const value = normalizeText(word);
  const variants = new Set(value ? [value] : []);
  if (value.length < 2) return variants;

  if (value.endsWith('a')) {
    const stem = value.slice(0, -1);
    if (stem.length >= 3) variants.add(stem);
    ['i', 'y', 'e', 'ie', 'u', 'o'].forEach((ending) => variants.add(`${stem}${ending}`));
    if (stem.endsWith('w')) variants.add(`${stem}ie`); // Ewa → Ewie
    if (stem.endsWith('d')) variants.add(`${stem}zie`); // Ada → Adzie
  }

  if (value.endsWith('ek') && value.length > 3) {
    const stem = value.slice(0, -2);
    ['ek', 'ka', 'kowi', 'kiem', 'ku'].forEach((ending) => variants.add(`${stem}${ending}`));
  } else if (!value.endsWith('a')) {
    ['a', 'owi', 'em', 'ie', 'u'].forEach((ending) => variants.add(`${value}${ending}`));
  }
  return variants;
}

function voiceProfileTokenMatch(token, profileWord) {
  if (!token || !profileWord) return 0;
  const value = normalizeText(profileWord);
  if (token === value) return 100;
  return voiceProfileVariants(value).has(token) ? 80 : 0;
}

function resolveVoiceProfile(normalized) {
  const text = normalizeText(normalized);
  const tokens = text.split(' ').filter(Boolean);
  const matches = [];
  getAvailableProfiles().forEach((profile) => {
    const normalizedName = normalizeText(profile.name);
    const nameWords = normalizedName.split(' ').filter(Boolean);
    if (!nameWords.length) return;
    const escapedName = normalizedName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const exactMatch = text.match(new RegExp(`(?:^|\\s)(${escapedName})(?=\\s|$)`));
    if (exactMatch) {
      const charIndex = exactMatch.index + exactMatch[0].length - exactMatch[1].length;
      matches.push({
        profile,
        score: 200 + normalizedName.length,
        matched: exactMatch[1],
        tokenIndex: -1,
        charIndex,
      });
      return;
    }
    let best = null;
    tokens.forEach((token, tokenIndex) => {
      nameWords.forEach((word, wordIndex) => {
        const score = voiceProfileTokenMatch(token, word) - wordIndex;
        if (score > 0 && (!best || score > best.score))
          best = { score, matched: token, tokenIndex };
      });
    });
    if (best) matches.push({ profile, ...best });
  });
  if (!matches.length) return { profile: null, command: text, ambiguous: false };
  matches.sort((a, b) => b.score - a.score || b.matched.length - a.matched.length);
  const topScore = matches[0].score;
  const topMatches = matches.filter((item) => item.score === topScore);
  if (topMatches.length > 1) return { profile: null, command: text, ambiguous: true };
  const match = matches[0];
  let command;
  if (match.tokenIndex >= 0) {
    const commandTokens = [...tokens];
    commandTokens.splice(match.tokenIndex, 1);
    command = commandTokens.join(' ');
  } else {
    const charIndex = Number.isInteger(match.charIndex)
      ? match.charIndex
      : text.indexOf(match.matched);
    command = `${text.slice(0, charIndex)} ${text.slice(charIndex + match.matched.length)}`;
  }
  return { profile: match.profile, command: normalizeText(command), ambiguous: false };
}

function isProfileOnlyVoiceCommand(command) {
  return (
    !command ||
    /^(?:wybierz|wybierz profil|profil|przelacz|przelacz profil|dla|otworz profil|pokaz profil)$/.test(
      command
    )
  );
}

function activateVoiceProfile(profile) {
  if (!profile || profile.archivedAt) return false;
  const changed = profile.id !== data.activeProfileId;
  if (changed && !setActiveProfileId(profile.id, { refresh: false })) return false;
  todayDashboardMode = 'profile';
  if (changed) resetQuickDraftForToday();
  return true;
}

function processVoiceCommand(transcript) {
  const originalNormalized = normalizeText(transcript);
  const profileMatch = resolveVoiceProfile(originalNormalized);
  lastRecognizedText = transcript;

  if (profileMatch.ambiguous) {
    showToast(
      'Nie wiadomo, którego profilu dotyczy polecenie. Powiedz pełną nazwę profilu.',
      'error'
    );
    speakIfEnabled('Powiedz pełną nazwę profilu.');
    return;
  }

  let normalized = profileMatch.command || originalNormalized;
  const targetProfile = profileMatch.profile;
  if (targetProfile && !activateVoiceProfile(targetProfile)) {
    showToast('Nie udało się przełączyć profilu.', 'error');
    return;
  }

  if (targetProfile && isProfileOnlyVoiceCommand(normalized)) {
    renderAll();
    showToast(`Wybrano profil: ${targetProfile.name}.`, 'success');
    speakIfEnabled(`Wybrano profil ${targetProfile.name}.`);
    return;
  }

  if (/\b(anuluj|nie zapisuj|wyczysc)\b/.test(normalized)) {
    resetQuickDraftForToday();
    renderToday();
    showToast(`Anulowano przygotowane zmiany dla profilu ${getActiveProfile().name}.`);
    speakIfEnabled('Anulowano.');
    return;
  }

  if (
    /\b(zapisz|potwierdz|tak)\b/.test(normalized) &&
    (quickDraft.status === 'skipped' || (quickDraft.side && quickDraft.site))
  ) {
    saveQuickDraft();
    return;
  }

  if (/\b(kalendarz|pokaz kalendarz)\b/.test(normalized) && !containsInjectionDetails(normalized)) {
    calendarProfileScope = data.activeProfileId;
    switchView('calendar');
    speakIfEnabled(`Otwieram kalendarz profilu ${getActiveProfile().name}.`);
    return;
  }
  if (
    /\b(historia|pokaz historie|ostatni zastrzyk)\b/.test(normalized) &&
    !containsInjectionDetails(normalized)
  ) {
    historyProfileScope = data.activeProfileId;
    switchView('history');
    speakIfEnabled(`Otwieram historię profilu ${getActiveProfile().name}.`);
    return;
  }
  if (/\b(ustawienia|wiecej)\b/.test(normalized) && !containsInjectionDetails(normalized)) {
    switchView('more');
    speakIfEnabled(`Otwieram ustawienia profilu ${getActiveProfile().name}.`);
    return;
  }
  if (/\b(dzisiaj|strona glowna)\b/.test(normalized) && !containsInjectionDetails(normalized)) {
    resetQuickDraftForToday();
    switchView('today');
    return;
  }
  if (
    /\b(popraw|edytuj|wpisz recznie)\b/.test(normalized) &&
    !containsInjectionDetails(normalized)
  ) {
    openEntryDialog(quickDraft.id || null, quickDraft);
    return;
  }

  const parsed = parseVoiceEntry(normalized);
  if (!Object.keys(parsed).length) {
    showToast('Nie rozpoznano daty, dawki ani miejsca wkłucia.', 'error');
    speakIfEnabled('Nie rozpoznano polecenia.');
    return;
  }
  applyVoiceEntryToDraft(parsed);
  quickDraftTouched = true;
  renderToday();

  const profileName = getActiveProfile().name;
  if (quickDraft.status === 'skipped') {
    const message = `Rozpoznano pominięcie dawki dla profilu ${profileName}, ${formatDateSpeech(quickDraft.date)}.`;
    showToast(
      `${message} Potwierdź przyciskiem „Zapisz” lub powiedz „zapisz ${profileName}”.`,
      'success'
    );
    speakIfEnabled(`${message} Powiedz zapisz, aby potwierdzić.`);
    if (!data.settings.voiceConfirm) saveQuickDraft();
    return;
  }

  if (!quickDraft.side || !quickDraft.site) {
    const missing =
      !quickDraft.side && !quickDraft.site
        ? 'stronę i miejsce'
        : !quickDraft.side
          ? 'stronę'
          : 'miejsce';
    const message = `Profil ${profileName}. Rozpoznano częściowo. Data wpisu: ${formatDateSpeech(quickDraft.date)}. Podaj jeszcze ${missing}.`;
    showToast(message, 'error');
    speakIfEnabled(message);
    return;
  }

  const message = `${profileName}: rozpoznano ${formatPlace(quickDraft.side, quickDraft.site)}, dawka ${formatDose(quickDraft.dose)} ${quickDraft.unit}, ${formatDateSpeech(quickDraft.date)}.`;
  showToast(`${message} Potwierdź zapis.`, 'success');
  speakIfEnabled(`${message} Powiedz zapisz, aby potwierdzić.`);
  if (!data.settings.voiceConfirm) saveQuickDraft();
}

function applyVoiceEntryToDraft(parsed) {
  let base = quickDraft;
  if (parsed.date && parsed.date !== quickDraft.date) {
    const existing = getEntryForDate(parsed.date);
    base = existing
      ? { ...existing }
      : createDefaultDraft({ date: parsed.date, time: parsed.time || localTime() });
  }
  quickDraft = { ...base, ...parsed };

  if (parsed.status === 'skipped') {
    quickDraft.dose = '';
    quickDraft.unit = '';
    quickDraft.side = '';
    quickDraft.site = '';
    return;
  }

  if (parsed.status === 'given') {
    quickDraft.status = 'given';
    if (!quickDraft.dose) quickDraft.dose = data.settings.defaultDose;
    if (!quickDraft.unit) quickDraft.unit = data.settings.unit;
  }
}

function parseVoiceEntry(normalized) {
  const now = new Date();
  const result = {};
  const date = parseDateFromSpeech(normalized, now);
  const time = parseTimeFromSpeech(normalized);
  if (date) result.date = date;
  if (time) result.time = time;

  const skipped = /\b(pomin|pomini|nie podano|bez dawki)\w*/.test(normalized);
  if (skipped) result.status = 'skipped';

  if (/\blew\w*/.test(normalized)) result.side = 'lewa';
  else if (/\bpraw\w*/.test(normalized)) result.side = 'prawa';

  if (/brzuch|brzusz/.test(normalized)) result.site = 'brzuch';
  else if (/\budo\b|\buda\b|\bnog\w*/.test(normalized)) result.site = 'udo';
  else if (/ramie|ramienia/.test(normalized)) result.site = 'ramię';
  else if (/poslad/.test(normalized)) result.site = 'pośladek';
  else if (/lopatk/.test(normalized)) result.site = 'łopatka';

  const dose = parseDoseFromSpeech(normalized);
  if (dose) result.dose = dose;
  if (!skipped && (result.side || result.site || result.dose)) result.status = 'given';
  return result;
}

function parseDateFromSpeech(text, now = new Date()) {
  if (/przedwczoraj/.test(text)) {
    const date = new Date(now);
    date.setDate(date.getDate() - 2);
    return localDateISO(date);
  }
  if (/wczoraj/.test(text)) {
    const date = new Date(now);
    date.setDate(date.getDate() - 1);
    return localDateISO(date);
  }
  if (/dzis/.test(text)) return localDateISO(now);

  const numeric = text.match(/\b(\d{1,2})[.\-/](\d{1,2})(?:[.\-/](\d{2,4}))?\b/);
  if (numeric) {
    const day = Number(numeric[1]);
    const month = Number(numeric[2]);
    let year = numeric[3] ? Number(numeric[3]) : now.getFullYear();
    if (year < 100) year += 2000;
    if (isValidDateParts(year, month, day)) return datePartsToISO(year, month, day);
  }

  const monthPattern = Object.keys(MONTHS_NORMALIZED).join('|');
  const words = text.match(new RegExp(`\\b(\\d{1,2})\\s+(${monthPattern})(?:\\s+(\\d{4}))?\\b`));
  if (words) {
    const day = Number(words[1]);
    const month = MONTHS_NORMALIZED[words[2]] + 1;
    const year = words[3] ? Number(words[3]) : now.getFullYear();
    if (isValidDateParts(year, month, day)) return datePartsToISO(year, month, day);
  }
  return '';
}

function parseTimeFromSpeech(text) {
  const match = text.match(/(?:godzina|godzine|\bo)\s+(\d{1,2})(?:(?::|\s)(\d{2}))?\b/);
  if (!match) return '';
  const hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  if (hour > 23 || minute > 59) return '';
  return `${pad(hour)}:${pad(minute)}`;
}

function parseDoseFromSpeech(text) {
  const numeric = text.match(/dawk\w*\s+(\d+(?:[.,]\d+)?)/);
  if (numeric) return normalizeDose(numeric[1]);

  const wordMatch = text.match(
    /dawk\w*\s+([a-z\s]+?)(?=\s+(?:lew|praw|brzuch|udo|nog|ramie|poslad|lopatk|dzis|wczoraj|godzin)|$)/
  );
  if (!wordMatch) return '';
  const phrase = wordMatch[1].trim();
  const numberWords = {
    zero: '0',
    jeden: '1',
    jedna: '1',
    jedno: '1',
    dwa: '2',
    dwie: '2',
    trzy: '3',
    cztery: '4',
    piec: '5',
    szesc: '6',
    siedem: '7',
    osiem: '8',
    dziewiec: '9',
    dziesiec: '10',
  };
  const parts = phrase.split(/\s+(?:przecinek|kropka)\s+/);
  const left = numberWords[parts[0]] ?? '';
  if (!left) return '';
  if (parts.length === 1) return `${left},0`;
  const rightTokens = parts[1]
    .split(/\s+/)
    .map((token) => numberWords[token])
    .filter((token) => token !== undefined);
  return rightTokens.length ? `${left},${rightTokens.join('')}` : '';
}

function containsInjectionDetails(text) {
  return /brzuch|udo|nog|ramie|poslad|lopatk|dawk|pomin|lew\w*|praw\w*/.test(text);
}

function speakIfEnabled(text) {
  if (!data.settings.voiceFeedback || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'pl-PL';
  utterance.rate = 1;
  window.speechSynthesis.speak(utterance);
}
function isNativeAndroidApp() {
  return Boolean(window.NativeBridge?.isNative);
}

function bindNativeEvents() {
  window.addEventListener('nativeBackButton', handleNativeBackButton);
  window.addEventListener('nativeAppResume', () => {
    updateCurrentDateHeader();
    renderAll();
    scheduleDailyReminder();
    updatePermissionStatuses();
    refreshReminderDiagnostics();
  });
  window.addEventListener('nativeNotificationAction', (event) => {
    const profileId = sanitizeProfileId(event.detail?.profileId);
    const notificationDate = String(event.detail?.date || '');
    const profile = profileId ? getProfileById(profileId) : null;
    if (
      profile &&
      isValidIsoDate(notificationDate) &&
      notificationDate > (profile.meta.lastReminderDate || '')
    ) {
      profile.meta.lastReminderDate = notificationDate;
      persistData({ notifyError: false });
    }
    if (profileId) setActiveProfileId(profileId, { refresh: true });
    todayDashboardMode = 'profile';
    switchView('today', { updateHash: true, focus: false, smooth: false });
  });
  window.NativeBridge?.notificationEventsReady?.();
}

function handleNativeBackButton() {
  const dialogs = [
    el['profile-delete-dialog'],
    el['profile-editor-dialog'],
    el['profiles-dialog'],
    el['permissions-dialog'],
    el['place-picker-dialog'],
    el['entry-dialog'],
    el['backup-dialog'],
    el['export-report-dialog'],
    el['report-preview-dialog'],
  ];
  const openDialog = dialogs.find((dialog) => dialog?.open);
  if (openDialog) {
    if (openDialog === el['entry-dialog']) closeEntryDialog();
    else if (openDialog === el['place-picker-dialog']) closePlacePicker();
    else if (openDialog === el['backup-dialog']) closeBackupPanel();
    else if (
      openDialog === el['export-report-dialog'] ||
      openDialog === el['report-preview-dialog']
    )
      closeDataDialog(openDialog);
    else openDialog.close();
    return;
  }
  if (activeView !== 'today') {
    switchView('today');
    return;
  }
  window.NativeBridge?.exitApp?.();
}

function handleGlobalKeyboard(event) {
  const key = event.key.toLowerCase();
  const targetIsField = event.target.matches('input, textarea, select, [contenteditable="true"]');

  if (event.key === 'Escape') {
    if (el['report-preview-dialog'].open) closeDataDialog(el['report-preview-dialog']);
    else if (el['export-report-dialog'].open) closeDataDialog(el['export-report-dialog']);
    else if (el['backup-dialog'].open) closeBackupPanel();
    else if (el['entry-dialog'].open) closeEntryDialog();
    else if (el['place-picker-dialog'].open) closePlacePicker();
    else if (el['permissions-dialog'].open) el['permissions-dialog'].close();
    else stopVoiceRecognition();
    return;
  }

  if (event.altKey && !event.ctrlKey && !event.metaKey) {
    const viewMap = { 1: 'today', 2: 'calendar', 3: 'history', 4: 'more' };
    if (viewMap[event.key]) {
      event.preventDefault();
      switchView(viewMap[event.key]);
      return;
    }
    if (key === 'm') {
      event.preventDefault();
      switchView('today');
      toggleVoiceRecognition();
      return;
    }
    if (key === 'n') {
      event.preventDefault();
      openEntryForDate(localDateISO());
      return;
    }
    if (key === 'p') {
      event.preventDefault();
      switchView('more');
      openReportPreview();
      return;
    }
    if (key === 'w') {
      event.preventDefault();
      exportWord();
      return;
    }
  }

  if (event.ctrlKey && event.key === 'Enter') {
    event.preventDefault();
    if (el['entry-dialog'].open) el['entry-form'].requestSubmit();
    else if (!el['save-button'].disabled) saveQuickDraft();
    return;
  }

  if (!targetIsField && key === '/' && activeView === 'history') {
    event.preventDefault();
    el['history-search'].focus();
  }
}
const PWA_INSTALL_QUESTION_KEY = 'dzienniczek-hormonu-pwa-install-question-v1';
let pwaInstallQuestionPending = false;

function isPwaInstallQuestionCompleted() {
  try {
    return localStorage.getItem(PWA_INSTALL_QUESTION_KEY) === 'done';
  } catch {
    return false;
  }
}

function markPwaInstallQuestionCompleted() {
  try {
    localStorage.setItem(PWA_INSTALL_QUESTION_KEY, 'done');
  } catch {}
}

function canOfferPwaInstallation() {
  return !isNativeAndroidApp() && !isStandalonePwa();
}

function showFirstRunPwaInstallQuestion() {
  if (!canOfferPwaInstallation() || isPwaInstallQuestionCompleted()) return;
  pwaInstallQuestionPending = true;
  window.setTimeout(() => {
    if (el['permissions-dialog']?.open) return;
    pwaInstallQuestionPending = false;
    el['pwa-install-dialog-note']?.classList.toggle('is-hidden', Boolean(deferredInstallPrompt));
    if (!el['pwa-install-dialog']?.open) el['pwa-install-dialog']?.showModal();
  }, 220);
}

function finishFirstRunAndOfferPwaInstall() {
  if (!canOfferPwaInstallation() || isPwaInstallQuestionCompleted()) return;
  showFirstRunPwaInstallQuestion();
}

async function confirmFirstRunPwaInstall() {
  markPwaInstallQuestionCompleted();
  if (el['pwa-install-dialog']?.open) el['pwa-install-dialog'].close();
  await installPwa();
}

function postponeFirstRunPwaInstall() {
  markPwaInstallQuestionCompleted();
  if (el['pwa-install-dialog']?.open) el['pwa-install-dialog'].close();
  showToast('Aplikację możesz zainstalować później w Ustawieniach → Informacje o aplikacji.', 'success');
}

async function installPwa() {
  if (!canOfferPwaInstallation()) {
    showToast('Aplikacja jest już zainstalowana.', 'success');
    return false;
  }
  if (!deferredInstallPrompt) {
    showToast('Otwórz menu przeglądarki i wybierz „Zainstaluj aplikację” lub „Dodaj do ekranu głównego”.');
    return false;
  }
  deferredInstallPrompt.prompt();
  try {
    const choice = await deferredInstallPrompt.userChoice;
    if (choice?.outcome === 'accepted') markPwaInstallQuestionCompleted();
  } finally {
    deferredInstallPrompt = null;
    updateOnlineInstallState();
    refreshPwaRuntimeStatus();
  }
  return true;
}

function updateOnlineInstallState() {
  const standalone = isStandalonePwa();
  const native = isNativeAndroidApp();
  const browserPwa = !native && !standalone;
  [el['header-install-button'], el['desktop-install-button']].forEach((button) => {
    button?.classList.toggle('is-hidden', !browserPwa || !deferredInstallPrompt);
  });
  if (el['settings-install-button']) {
    el['settings-install-button'].classList.toggle('is-hidden', !browserPwa);
    el['settings-install-button'].disabled = false;
    el['settings-install-button'].textContent = deferredInstallPrompt
      ? 'Zainstaluj aplikację teraz'
      : 'Jak zainstalować aplikację';
  }
  if (el['pwa-install-dialog-note']) {
    el['pwa-install-dialog-note'].classList.toggle('is-hidden', Boolean(deferredInstallPrompt));
  }
  if (pwaInstallQuestionPending && deferredInstallPrompt) showFirstRunPwaInstallQuestion();
  if (el['pwa-maintenance-controls']) refreshPwaRuntimeStatus();
}
let trackedPwaRegistration = null;
let pendingPwaWorker = null;
let reloadAfterPwaActivation = false;
let pwaUpdateToastShown = false;

function isStandalonePwa() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function setPwaDiagnostic(id, text, state = 'neutral') {
  const node = el[id];
  if (!node) return;
  node.textContent = text;
  node.dataset.state = state;
}

function setPwaControlsBusy(busy) {
  ['check-update-button', 'refresh-pwa-resources-button', 'apply-pwa-update-button'].forEach(
    (id) => {
      if (el[id]) el[id].disabled = Boolean(busy);
    }
  );
}

function showPwaUpdateReady(worker) {
  if (!worker || isNativeAndroidApp()) return;
  pendingPwaWorker = worker;
  el['apply-pwa-update-button']?.classList.remove('is-hidden');
  setUpdateStatus('Dostępna jest nowa wersja. Zastosuj ją, aby odświeżyć aplikację.', 'success');
  setPwaDiagnostic('pwa-worker-status', 'Aktualizacja gotowa', 'warning');
  if (!pwaUpdateToastShown) {
    pwaUpdateToastShown = true;
    showToast('Dostępna jest nowa wersja aplikacji.', 'success');
  }
}

function observePwaWorker(worker) {
  if (!worker) return;
  const updateState = () => {
    if (worker.state === 'installed' && navigator.serviceWorker.controller) {
      showPwaUpdateReady(worker);
    }
  };
  worker.addEventListener('statechange', updateState);
  updateState();
}

function setupPwaUpdateTracking(registration) {
  if (!registration || isNativeAndroidApp()) return;
  if (trackedPwaRegistration === registration) {
    if (registration.waiting) showPwaUpdateReady(registration.waiting);
    return;
  }
  trackedPwaRegistration = registration;
  if (registration.waiting) showPwaUpdateReady(registration.waiting);
  if (registration.installing) observePwaWorker(registration.installing);
  registration.addEventListener('updatefound', () => observePwaWorker(registration.installing));

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    pendingPwaWorker = null;
    pwaUpdateToastShown = false;
    if (reloadAfterPwaActivation) {
      reloadAfterPwaActivation = false;
      window.location.reload();
      return;
    }
    refreshPwaRuntimeStatus();
  });
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type === 'PWA_ACTIVATED') refreshPwaRuntimeStatus();
  });
  window.addEventListener('online', refreshPwaRuntimeStatus);
  window.addEventListener('offline', refreshPwaRuntimeStatus);
}

function sendPwaWorkerMessage(worker, type, payload = {}, timeoutMs = 15000) {
  if (!worker || !('MessageChannel' in window)) {
    return Promise.resolve({ ok: false, error: 'worker_unavailable' });
  }
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timeout = window.setTimeout(
      () => resolve({ ok: false, error: 'worker_timeout' }),
      timeoutMs
    );
    channel.port1.onmessage = (event) => {
      window.clearTimeout(timeout);
      resolve(event.data || { ok: false, error: 'empty_response' });
    };
    worker.postMessage({ type, ...payload }, [channel.port2]);
  });
}

async function readPwaCacheStatus() {
  const worker = navigator.serviceWorker?.controller || serviceWorkerRegistration?.active;
  return sendPwaWorkerMessage(worker, 'GET_PWA_STATUS', {}, 3000);
}

async function refreshPwaRuntimeStatus() {
  if (!el['pwa-maintenance-controls']) return null;
  const native = isNativeAndroidApp();
  el['pwa-maintenance-controls'].hidden = native;
  if (native) return null;

  const supported = 'serviceWorker' in navigator;
  const workerReady = Boolean(navigator.serviceWorker?.controller || serviceWorkerRegistration?.active);
  setPwaDiagnostic(
    'pwa-worker-status',
    supported ? (workerReady ? 'Aktywny' : 'Uruchamianie…') : 'Brak obsługi',
    workerReady ? 'ready' : supported ? 'warning' : 'error'
  );
  const installText = isStandalonePwa()
    ? 'Zainstalowana'
    : deferredInstallPrompt
      ? 'Gotowa do instalacji'
      : 'Instalacja z menu przeglądarki';
  setPwaDiagnostic(
    'pwa-install-status',
    installText,
    isStandalonePwa() || deferredInstallPrompt ? 'ready' : 'neutral'
  );
  setPwaDiagnostic(
    'pwa-online-status',
    navigator.onLine ? 'Połączono' : 'Tryb offline',
    navigator.onLine ? 'ready' : 'warning'
  );

  const cacheStatus = workerReady ? await readPwaCacheStatus() : null;
  setPwaDiagnostic(
    'pwa-cache-status',
    cacheStatus?.ok ? 'Gotowy do pracy offline' : 'Przygotowywanie zasobów…',
    cacheStatus?.ok ? 'ready' : 'warning'
  );
  if (pendingPwaWorker || serviceWorkerRegistration?.waiting) {
    showPwaUpdateReady(pendingPwaWorker || serviceWorkerRegistration.waiting);
  }
  return cacheStatus;
}

function waitForPwaWorker(worker, timeoutMs = 12000) {
  if (!worker || ['installed', 'activated', 'redundant'].includes(worker.state)) {
    return Promise.resolve(worker?.state || 'missing');
  }
  return new Promise((resolve) => {
    const timeout = window.setTimeout(() => resolve(worker.state), timeoutMs);
    const listener = () => {
      if (!['installed', 'activated', 'redundant'].includes(worker.state)) return;
      window.clearTimeout(timeout);
      worker.removeEventListener('statechange', listener);
      resolve(worker.state);
    };
    worker.addEventListener('statechange', listener);
  });
}

async function checkPwaUpdate({ announce = true } = {}) {
  if (isNativeAndroidApp()) return false;
  if (!serviceWorkerRegistration) {
    setUpdateStatus('Mechanizm aktualizacji nie jest jeszcze gotowy.', 'error');
    return false;
  }
  setPwaControlsBusy(true);
  setUpdateStatus('Sprawdzanie nowej wersji…');
  try {
    await serviceWorkerRegistration.update();
    if (serviceWorkerRegistration.installing) {
      observePwaWorker(serviceWorkerRegistration.installing);
      await waitForPwaWorker(serviceWorkerRegistration.installing);
    }
    const waiting = serviceWorkerRegistration.waiting || pendingPwaWorker;
    if (waiting) {
      showPwaUpdateReady(waiting);
      return true;
    }
    setUpdateStatus(`Masz aktualną wersję ${currentAppVersion}.`, 'success');
    if (announce) showToast('Aplikacja korzysta z aktualnej wersji.', 'success');
    await refreshPwaRuntimeStatus();
    return false;
  } catch (error) {
    console.warn('Nie udało się sprawdzić aktualizacji PWA:', error);
    setUpdateStatus(
      navigator.onLine
        ? 'Nie udało się sprawdzić aktualizacji.'
        : 'Brak internetu — aplikacja nadal działa z zapisanych zasobów.',
      'error'
    );
    return false;
  } finally {
    setPwaControlsBusy(false);
  }
}

async function applyPwaUpdate() {
  const worker = serviceWorkerRegistration?.waiting || pendingPwaWorker;
  if (!worker) {
    showToast('Nie ma oczekującej aktualizacji.', 'error');
    return false;
  }
  setPwaControlsBusy(true);
  setUpdateStatus('Włączanie nowej wersji…');
  reloadAfterPwaActivation = true;
  worker.postMessage({ type: 'SKIP_WAITING' });
  window.setTimeout(() => {
    if (!reloadAfterPwaActivation) return;
    reloadAfterPwaActivation = false;
    setPwaControlsBusy(false);
    setUpdateStatus('Aktualizacja czeka na zamknięcie pozostałych kart aplikacji.', 'error');
  }, 12000);
  return true;
}

async function refreshPwaResources() {
  if (isNativeAndroidApp()) return false;
  if (!navigator.onLine) {
    showToast('Ręczne odświeżenie zasobów wymaga internetu.', 'error');
    return false;
  }
  setPwaControlsBusy(true);
  setUpdateStatus('Pobieranie aktualnych plików aplikacji…');
  try {
    await serviceWorkerRegistration?.update();
    if (serviceWorkerRegistration?.installing) {
      observePwaWorker(serviceWorkerRegistration.installing);
      await waitForPwaWorker(serviceWorkerRegistration.installing);
    }
    const waiting = serviceWorkerRegistration?.waiting || pendingPwaWorker;
    if (waiting) {
      pendingPwaWorker = waiting;
      return applyPwaUpdate();
    }
    const worker = navigator.serviceWorker?.controller || serviceWorkerRegistration?.active;
    const result = await sendPwaWorkerMessage(worker, 'REFRESH_APP_RESOURCES');
    if (!result?.ok) throw new Error(result?.error || 'refresh_failed');
    setUpdateStatus('Zasoby odświeżone. Ponowne uruchamianie aplikacji…', 'success');
    window.setTimeout(() => window.location.reload(), 250);
    return true;
  } catch (error) {
    console.warn('Nie udało się odświeżyć zasobów PWA:', error);
    setUpdateStatus('Nie udało się odświeżyć zasobów. Dotychczasowy cache pozostaje aktywny.', 'error');
    showToast('Odświeżenie aplikacji nie powiodło się.', 'error');
    return false;
  } finally {
    setPwaControlsBusy(false);
  }
}

async function loadVersion() {
  try {
    const response = await fetch('./app-version.json', { cache: 'no-store' });
    if (!response.ok) throw new Error('Brak pliku wersji');
    const version = await response.json();
    const shortVersion = String(version.version || '').split(' - ')[0] || '1.0';
    currentAppVersion = shortVersion;
    el['version-label'].textContent = `Wersja ${version.version}`;
    if (el['settings-version-label']) el['settings-version-label'].textContent = `v${shortVersion}`;
    document.querySelectorAll('.brand-version').forEach((label) => {
      label.textContent = `v${shortVersion}`;
    });
    document.title = `Dzienniczek Hormonu v${shortVersion}`;
  } catch {
    currentAppVersion = '1.0.0';
    el['version-label'].textContent = 'Wersja 1.0';
    if (el['settings-version-label']) el['settings-version-label'].textContent = 'v1.0';
    document.querySelectorAll('.brand-version').forEach((label) => {
      label.textContent = 'v1.0';
    });
  }
}

async function readReminderStateFromServiceWorker() {
  if (!serviceWorkerRegistration?.active || !('MessageChannel' in window)) return null;
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timeout = window.setTimeout(() => resolve(null), 1200);
    channel.port1.onmessage = (event) => {
      window.clearTimeout(timeout);
      resolve(event.data || null);
    };
    serviceWorkerRegistration.active.postMessage({ type: 'GET_REMINDER_STATE' }, [channel.port2]);
  });
}

async function registerServiceWorker() {
  if (isNativeAndroidApp()) return null;
  if (!('serviceWorker' in navigator)) return null;
  try {
    serviceWorkerRegistration = await navigator.serviceWorker.register('./service-worker.js', {
      updateViaCache: 'none',
    });
    setupPwaUpdateTracking(serviceWorkerRegistration);
    serviceWorkerRegistration = await navigator.serviceWorker.ready;
    setupPwaUpdateTracking(serviceWorkerRegistration);
    const workerState = await readReminderStateFromServiceWorker();
    mergeReminderStateFromServiceWorker(workerState);
    await syncReminderStateWithServiceWorker();
    await registerPeriodicReminder();
    await refreshPwaRuntimeStatus();
    window.setTimeout(() => checkPwaUpdate({ announce: false }), 1500);
    return serviceWorkerRegistration;
  } catch (error) {
    console.warn('Nie udało się zarejestrować service workera:', error);
    await refreshPwaRuntimeStatus();
    return null;
  }
}
function setUpdateStatus(message, kind = '') {
  if (!el['update-status']) return;
  el['update-status'].textContent = message;
  el['update-status'].classList.toggle('text-success', kind === 'success');
  el['update-status'].classList.toggle('text-danger', kind === 'error');
}

async function checkForUpdates() {
  if (!isNativeAndroidApp()) return checkPwaUpdate({ announce: true });
  const button = el['check-update-button'];
  button.disabled = true;
  setUpdateStatus('Sprawdzanie wersji aplikacji…');
  try {
    const localVersionResponse = await fetch('./app-version.json', { cache: 'no-store' });
    if (localVersionResponse.ok) {
      const localVersion = await localVersionResponse.json();
      currentAppVersion = String(localVersion.version || currentAppVersion).replace(/^v/i, '');
    }
    setUpdateStatus(
      `Wersja ${currentAppVersion}. Aktualizacje są instalowane bezpiecznie przez Google Play.`,
      'success'
    );
  } catch (error) {
    console.warn('Nie udało się odczytać wersji aplikacji:', error);
    setUpdateStatus('Aktualizacje są instalowane bezpiecznie przez Google Play.');
  } finally {
    button.disabled = false;
  }
}
// Wersja Android działa wyłącznie na zasobach dołączonych do aplikacji.
const browserFetchBeforeNativeFix = window.fetch.bind(window);
window.fetch = async function nativeAwareFetch(input, options) {
  const rawUrl =
    typeof Request !== 'undefined' && input instanceof Request ? input.url : String(input || '');
  let absoluteUrl = rawUrl;
  try {
    absoluteUrl = new URL(rawUrl, window.location.href).href;
  } catch {}

  if (
    isNativeAndroidApp() &&
    /\/app-version\.json(?:[?#]|$)/i.test(absoluteUrl) &&
    typeof window.AndroidNative?.appVersion === 'function'
  ) {
    const version = String(window.AndroidNative.appVersion() || '').trim();
    if (version) {
      return new Response(JSON.stringify({ version }), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }
  }

  return browserFetchBeforeNativeFix(input, options);
};

function applyRuntimeLayoutFixes() {
  if (typeof document.querySelector !== 'function') return;
  const updateBox = document.querySelector('.settings-update-box');
  const infoPanel = document.querySelector('[data-settings-panel="about"]');
  if (updateBox && infoPanel && !infoPanel.contains(updateBox)) infoPanel.prepend(updateBox);

  const ampouleCard = document.querySelector('[data-settings-panel="ampoules"] .settings-card');
  const ampouleButton = document.getElementById('ampoule-new-button');
  const formGrid = ampouleCard?.querySelector('.form-grid');
  if (
    ampouleCard &&
    ampouleButton &&
    formGrid &&
    !document.querySelector('.ampoule-primary-action')
  ) {
    const box = document.createElement('div');
    box.className = 'ampoule-primary-action';
    box.innerHTML =
      '<div><strong>Odłóż obecną ampułkę</strong><span>Zachowasz pozostałą ilość leku i później będzie można wrócić do tej ampułki.</span></div>';
    ampouleButton.className = 'button button--primary';
    box.appendChild(ampouleButton);
    ampouleCard.insertBefore(box, formGrid);

    const heading = document.createElement('div');
    heading.className = 'ampoule-settings-heading';
    heading.innerHTML =
      '<strong>Ustawienia bieżącej ampułki</strong><span>Data otwarcia, numer, pojemność i zużycie na jedno podanie.</span>';
    ampouleCard.insertBefore(heading, formGrid);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', applyRuntimeLayoutFixes, { once: true });
} else {
  applyRuntimeLayoutFixes();
}
  function iconSvg(name, extraClass = '') {
    const safeName = /^[a-z0-9-]+$/.test(String(name)) ? String(name) : 'info';
    const safeClass = String(extraClass)
      .split(/\s+/)
      .filter((item) => /^[a-z0-9_-]+$/i.test(item))
      .join(' ');
    return `<svg class="app-icon${safeClass ? ` ${safeClass}` : ''}" aria-hidden="true" focusable="false"><use href="#icon-${safeName}"></use></svg>`;
  }

  function getEntriesAscending() {
    return [...data.entries].sort((a, b) => `${a.date}T${a.time || '00:00'}`.localeCompare(`${b.date}T${b.time || '00:00'}`));
  }

  function getEntriesSorted() {
    return [...data.entries].sort((a, b) => `${b.date}T${b.time || '00:00'}`.localeCompare(`${a.date}T${a.time || '00:00'}`));
  }

  function groupEntriesByDate() {
    const map = new Map();
    data.entries.forEach((entry) => {
      if (!map.has(entry.date)) map.set(entry.date, []);
      map.get(entry.date).push(entry);
    });
    return map;
  }

  function formatPlace(side, site) {
    if (!side || !site) return 'nie wybrano';
    const adjectives = {
      brzuch: side === 'lewa' ? 'lewy' : 'prawy',
      udo: side === 'lewa' ? 'lewe' : 'prawe',
      'ramię': side === 'lewa' ? 'lewe' : 'prawe',
      'pośladek': side === 'lewa' ? 'lewy' : 'prawy',
      'łopatka': side === 'lewa' ? 'lewa' : 'prawa'
    };
    return `${adjectives[site] || side} ${SITE_LABELS[site] || site}`;
  }

  function formatDose(value) {
    return String(value ?? '').replace('.', ',');
  }

  function normalizeDose(value) {
    const cleaned = String(value ?? '').trim().replace(/\s/g, '').replace(',', '.');
    if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return '';
    const number = Number(cleaned);
    if (!Number.isFinite(number) || number <= 0 || number > 1000) return '';
    return cleaned.replace('.', ',');
  }

  function normalizeAmpouleNumber(value) {
    const number = Number.parseInt(String(value ?? '').trim(), 10);
    return Number.isFinite(number) && number >= 1 && number <= 999 ? number : 1;
  }

  function normalizeAmpouleDoseCount(value, fallback = 10) {
    const number = Number.parseInt(String(value ?? '').trim(), 10);
    return Number.isFinite(number) && number >= 1 && number <= 999 ? number : fallback;
  }

  function normalizeOptionalDayLimit(value) {
    const text = String(value ?? '').trim();
    if (!text) return '';
    const number = Number.parseInt(text, 10);
    return Number.isFinite(number) && number >= 1 && number <= 365 ? String(number) : '';
  }

  function normalizePositiveDecimal(value) {
    const normalized = normalizeDose(value);
    if (!normalized) return '';
    const number = decimalToNumber(normalized);
    if (!Number.isFinite(number) || number <= 0 || number > 1000) return '';
    return normalized;
  }

  function normalizeOptionalPositiveDecimal(value) {
    return String(value ?? '').trim() ? normalizePositiveDecimal(value) : '';
  }

  function decimalToNumber(value) {
    const number = Number(String(value ?? '').trim().replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(number) && number > 0 ? number : 0;
  }

  function formatDateShort(iso) {
    const date = parseISODate(iso);
    return new Intl.DateTimeFormat('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
  }

  function formatDateLong(iso) {
    const date = parseISODate(iso);
    return new Intl.DateTimeFormat('pl-PL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date);
  }

  function formatDateTimeShort(value) {
    if (!isValidDateTime(value)) return '';
    return new Intl.DateTimeFormat('pl-PL', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(value));
  }

  function formatDateSpeech(iso) {
    if (iso === localDateISO()) return 'dzisiaj';
    const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
    if (iso === localDateISO(yesterday)) return 'wczoraj';
    const date = parseISODate(iso);
    return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  }

  function localDateISO(date = new Date()) {
    return datePartsToISO(date.getFullYear(), date.getMonth() + 1, date.getDate());
  }

  function localTime(date = new Date()) {
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function datePartsToISO(year, month, day) {
    return `${year}-${pad(month)}-${pad(day)}`;
  }

  function parseISODate(iso) {
    const [year, month, day] = String(iso).split('-').map(Number);
    return new Date(year, month - 1, day, 12, 0, 0, 0);
  }

  function isValidDateParts(year, month, day) {
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  }

  function startOfMonth(date) {
    return new Date(date.getFullYear(), date.getMonth(), 1, 12, 0, 0, 0);
  }

  function mondayIndex(jsDay) {
    return (jsDay + 6) % 7;
  }

  function pad(value) {
    return String(value).padStart(2, '0');
  }

  function normalizeText(value) {
    return String(value || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[!?;,]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function capitalize(value) {
    return value ? value.charAt(0).toUpperCase() + value.slice(1) : '';
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function plural(number, one, few, many) {
    if (number === 1) return one;
    const last = number % 10;
    const lastTwo = number % 100;
    if (last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14)) return few;
    return many;
  }

  function createId() {
    return globalThis.crypto?.randomUUID?.() || `entry-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function safeFilenamePart(value) {
    const normalized = normalizeText(value).replaceAll('ł', 'l').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return normalized || 'profil';
  }

  function csvCell(value) {
    return `"${String(value ?? '').replaceAll('"', '""')}"`;
  }

  async function downloadFile(filename, content, type) {
    if (
      type === 'application/json' &&
      window.NativeBridge?.isNative &&
      typeof window.NativeBridge.saveJsonFile === 'function'
    ) {
      const result = await window.NativeBridge.saveJsonFile(filename, content);
      if (result?.success) return true;
      if (result?.state === 'cancelled') throw new Error('Anulowano zapis pliku JSON.');
      throw new Error('Android nie zapisał pliku JSON. Spróbuj ponownie.');
    }
    downloadBlob(filename, new Blob([content], { type }));
    return true;
  }

  function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function getToastRegion(type = '') {
    if (type !== 'error') return el['toast-region'];
    const openDialogs = Array.from(document.querySelectorAll('dialog[open]'));
    const topDialog = openDialogs.at(-1);
    if (!topDialog) return el['toast-region'];
    let region = topDialog.querySelector('.toast-region--dialog');
    if (!region) {
      region = document.createElement('div');
      region.className = 'toast-region toast-region--dialog';
      region.setAttribute('role', 'alert');
      region.setAttribute('aria-live', 'assertive');
      region.setAttribute('aria-atomic', 'true');
      topDialog.appendChild(region);
    }
    return region;
  }

  function prepareToastRegion(type = '') {
    const activeError = document.querySelector('.toast--error');
    if (type !== 'error' && activeError) return null;
    if (type === 'error') {
      document.querySelectorAll('.toast').forEach((item) => item.remove());
    }
    return getToastRegion(type);
  }

  function showToast(message, type = '', duration = 4200) {
    const region = prepareToastRegion(type);
    if (!region) return;
    const toast = document.createElement('div');
    toast.className = `toast${type ? ` toast--${type}` : ''}`;
    toast.textContent = message;
    if (type === 'error') toast.setAttribute('role', 'alert');
    region.appendChild(toast);
    window.setTimeout(() => toast.remove(), duration);
  }

  function showActionToast(message, actionLabel, action, type = 'success', duration = 8000) {
    const region = prepareToastRegion(type);
    if (!region) return;
    const toast = document.createElement('div');
    toast.className = `toast toast--action${type ? ` toast--${type}` : ''}`;
    const text = document.createElement('span');
    text.textContent = message;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast__action';
    button.textContent = actionLabel;
    let completed = false;
    const remove = () => { if (toast.isConnected) toast.remove(); };
    button.addEventListener('click', () => {
      if (completed) return;
      completed = true;
      remove();
      action();
    });
    toast.append(text, button);
    region.appendChild(toast);
    window.setTimeout(remove, duration);
  }

  function announce(message) {
    el['live-region'].textContent = '';
    window.setTimeout(() => { el['live-region'].textContent = message; }, 20);
  }
})();
