export const t = {
  app: {
    name: 'open-canvas',
  },
  cards: {
    gradeLabel: 'Current grade',
    due: 'due',
    dueIn: 'due in',
    dueMinutes: 'min',
    dueToday: 'due today',
    dueTomorrow: 'due tomorrow',
    overdue: 'overdue',
  },
  popup: {
    themingLabel: 'Theming',
    themesHeading: 'Themes',
    darkModeLabel: 'Dark mode',
    darkModeOptions: {
      always: 'Always',
      never: 'Never',
      device: 'Match device',
      schedule: 'Schedule',
    },
    allSettings: 'All settings',
    saveError: "Couldn't save — try again",
    loadError: "Couldn't load settings — try again",
    openSettingsError: "Couldn't open settings — try again",
  },
} as const;
