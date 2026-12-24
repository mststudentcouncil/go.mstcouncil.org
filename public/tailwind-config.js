if (typeof window !== 'undefined' && window.tailwind) {
  const prevConfig = window.tailwind.config || {};
  const prevExtend = prevConfig.theme?.extend || {};

  window.tailwind.config = {
    ...prevConfig,
    theme: {
      ...(prevConfig.theme || {}),
      extend: {
        ...prevExtend,
        spacing: {
          ...(prevExtend.spacing || {}),
          13: '3.25rem',
          15: '3.75rem',
          17: '4.25rem',
          18: '4.5rem',
          19: '4.75rem',
          21: '5.25rem',
          22: '5.5rem',
          23: '5.75rem'
        },
        fontFamily: {
          ...(prevExtend.fontFamily || {}),
          sans: ['Anuphan', 'sans-serif'],
          serif: ['Anuphan', 'sans-serif'],
          display: ['Anuphan', 'sans-serif'],
          anuphan: ['Anuphan', 'sans-serif'],
          mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'Anuphan', 'monospace']
        },
        colors: {
          ...(prevExtend.colors || {}),
          mstPurple: '#4C1D95',
          mstPurpleDeep: '#2E1065',
          mstPurpleLight: '#EDE9FE',
          mstYellow: '#FBBF24',
          mstGold: '#D4AF37',
          mstChampagne: '#FDE68A',
          mstCream: '#FAF8F5',
          mstDark: '#1E1B4B',
          lineGreen: '#06C755',
          'mst-purple': '#6A1B9A',
          'mst-yellow': '#FFD600',
          'mst-dark': '#2c2c2c',
          'mst-light': '#f3f0f7'
        }
      }
    }
  };
}