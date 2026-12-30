import { defineConfig } from 'vitepress'

export default defineConfig({
  lang: 'zh-CN',
  title: 'AI 工程学习笔记',
  description: 'Agent、RAG、大模型应用与 AI 项目实战笔记。',
  base: '/ai-notes/',
  cleanUrls: false,
  sitemap: { hostname: 'https://miscw.github.io/ai-notes/' },
  themeConfig: {
    nav: [
      { text: '文章目录', link: '/README' },
      { text: '写作模板', link: '/templates/article-template' }
    ],
    sidebar: [
      { text: '阅读指南', items: [{ text: '文章目录', link: '/README' }] },
      { text: 'Agent 基础与工程', items: [
        { text: '工作闭环与运行模式', link: '/articles/01-agent-patterns' },
        { text: '上下文与记忆管理', link: '/articles/04-agent-memory' }
      ] },
      { text: 'RAG 与可靠性', items: [
        { text: '混合检索：从召回到评估', link: '/articles/02-rag-retrieval' },
        { text: 'LLM 常见故障与处理', link: '/articles/03-llm-reliability' }
      ] },
      { text: '项目实战', items: [
        { text: '数字孪生与供应链（含视频）', link: '/articles/05-digital-twin-supply-chain' },
        { text: 'SQL Genius AI 问数平台', link: '/articles/06-sql-genius-chatbi' },
        {
          text: 'PR Guard Agent（多 Agent 审查）',
          collapsed: false,
          items: [
            { text: '第一阶段：多 Agent + Orca 构建 MVP', link: '/articles/07-pr-guard-agent-phase1' }
          ]
        }
      ] },
      { text: '继续写作', items: [
        { text: '通用文章模板', link: '/templates/article-template' },
        { text: '文章维护说明', link: '/CONTRIBUTING' }
      ] }
    ],
    search: { provider: 'local', options: { locales: { root: { translations: {
      button: { buttonText: '搜索文章', buttonAriaLabel: '搜索文章' },
      modal: { noResultsText: '没有找到相关内容', resetButtonTitle: '清除搜索',
        footer: { selectText: '选择', navigateText: '切换', closeText: '关闭' } }
    } } } } },
    outline: { label: '本页目录', level: [2, 3] },
    docFooter: { prev: '上一篇', next: '下一篇' },
    darkModeSwitchLabel: '切换主题',
    sidebarMenuLabel: '文章导航',
    returnToTopLabel: '返回顶部',
    socialLinks: [{ icon: 'github', link: 'https://github.com/miScw/ai-notes' }],
    editLink: { pattern: 'https://github.com/miScw/ai-notes/edit/main/:path', text: '在 GitHub 编辑本页' },
    footer: { message: '从个人学习笔记中整理，持续记录与修订。' }
  }
})
