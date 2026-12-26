// Starting configuration loaded by `npm run seed`. Once the admin app exists,
// services, stages, tasks and client types are edited there; the seed only
// adds what's missing and never overwrites admin changes.
//
// Every service follows the studio's four-stage process. The tasks are the
// default checklist copied into each new project for that service.

export const services = [
  {
    slug: 'digital-marketing',
    name: 'Digital Marketing',
    description: 'Campaigns, social media, search and paid advertising.',
    stages: {
      Discovery: ['Kick-off call', 'Audit current channels and analytics', 'Agree goals and KPIs'],
      Design: ['Channel and content strategy', 'Campaign plan and budget split', 'Creative concepts approved'],
      Develop: ['Set up tracking and accounts', 'Produce campaign content', 'Build landing pages and ads'],
      Deploy: ['Launch campaigns', 'Weekly optimisation', 'Monthly performance report'],
    },
  },
  {
    slug: 'website',
    name: 'Website Design & Development',
    description: 'Marketing sites and web platforms.',
    stages: {
      Discovery: ['Kick-off call', 'Content and sitemap gathered', 'Technical requirements agreed'],
      Design: ['Wireframes', 'Visual design', 'Design sign-off'],
      Develop: ['Build pages', 'Content entry', 'Testing on phones and browsers'],
      Deploy: ['Domain, hosting and SSL', 'Launch', 'Training and handover', 'Post-launch support'],
    },
  },
  {
    slug: 'software',
    name: 'Software Development',
    description: 'Custom software built around how your team works.',
    stages: {
      Discovery: ['Kick-off call', 'Process and requirements mapping', 'Scope and milestones agreed'],
      Design: ['System architecture', 'User flows and interface design', 'Design sign-off'],
      Develop: ['Build milestone features', 'Testing against real use cases', 'User acceptance testing'],
      Deploy: ['Production release', 'Data migration', 'Team training', 'Support period'],
    },
  },
  {
    slug: 'mobile-apps',
    name: 'Mobile Apps',
    description: 'iOS and Android apps.',
    stages: {
      Discovery: ['Kick-off call', 'User and feature requirements', 'Platform decisions'],
      Design: ['User flows', 'App interface design', 'Clickable prototype sign-off'],
      Develop: ['Build app features', 'Backend and integrations', 'Beta testing'],
      Deploy: ['App Store and Google Play submission', 'Launch', 'Monitoring and updates'],
    },
  },
  {
    slug: 'ecommerce',
    name: 'E-commerce',
    description: 'Online stores, payments and delivery.',
    stages: {
      Discovery: ['Kick-off call', 'Products, payments and delivery requirements', 'Platform choice'],
      Design: ['Store layout and product pages', 'Checkout flow', 'Design sign-off'],
      Develop: ['Store build', 'Product upload', 'Payment and delivery setup', 'Test orders'],
      Deploy: ['Launch', 'Order handling training', 'Post-launch support'],
    },
  },
  {
    slug: 'ai',
    name: 'AI Solutions',
    description: 'Custom AI applications built around your data and workflows.',
    stages: {
      Discovery: ['Kick-off call', 'Use case and success measures agreed', 'Data and systems review'],
      Design: ['Solution architecture and model choice', 'Prototype on sample data', 'Design sign-off'],
      Develop: ['Build application', 'Data and tool integrations', 'Quality and safety testing', 'User acceptance testing'],
      Deploy: ['Production release', 'Team training', 'Monitoring and improvements'],
    },
  },
  {
    slug: 'blockchain',
    name: 'Blockchain',
    description: 'Smart contracts and web3 products.',
    stages: {
      Discovery: ['Kick-off call', 'Use case and chain selection', 'Token and contract requirements'],
      Design: ['Contract architecture', 'Interface design', 'Design sign-off'],
      Develop: ['Smart contract development', 'Testnet deployment', 'Security review'],
      Deploy: ['Mainnet deployment', 'Launch', 'Monitoring and support'],
    },
  },
  {
    slug: 'writing',
    name: 'Writing',
    description: 'Copywriting, articles and content.',
    stages: {
      Discovery: ['Brief and audience', 'Tone of voice and keywords'],
      Design: ['Outline approved'],
      Develop: ['First draft', 'Revisions'],
      Deploy: ['Final copy delivered', 'Published'],
    },
  },
  {
    slug: 'audio-visual',
    name: 'Audio-Visual Production',
    description: 'Video, photography and audio.',
    stages: {
      Discovery: ['Creative brief', 'Concept agreed'],
      Design: ['Script and storyboard', 'Shoot planning and locations'],
      Develop: ['Production shoot', 'Editing', 'Review and revisions'],
      Deploy: ['Final files delivered', 'Published'],
    },
  },
  {
    slug: 'consultancy-design',
    name: 'Digital Consultancy & Design',
    description: 'Strategy, audits, branding and graphic design.',
    stages: {
      Discovery: ['Kick-off call', 'Research and audit'],
      Design: ['Recommendations or concepts', 'Review session'],
      Develop: ['Final deliverables', 'Revisions'],
      Deploy: ['Handover', 'Follow-up check-in'],
    },
  },
  {
    slug: 'fde',
    name: 'Forward Deployed Engineer (FDE)',
    description: 'Engineers embedded with your team to build and ship solutions.',
    stages: {
      Discovery: ['Kick-off call', 'Access and onboarding with client team', 'Problems and priorities mapped'],
      Design: ['Solution plan', 'Milestones and ways of working agreed'],
      Develop: ['Build with client team', 'Integrate with existing systems', 'Regular progress demos'],
      Deploy: ['Production rollout', 'Documentation and team training', 'Handover or extension review'],
    },
  },
];

// Placeholder client types; rename or replace them in the admin.
export const clientTypes = [
  {
    slug: 'website-ecommerce',
    name: 'Website & E-commerce',
    description: 'Businesses getting a website or online store.',
    services: ['website', 'ecommerce', 'writing', 'consultancy-design'],
  },
  {
    slug: 'marketing',
    name: 'Marketing & Content',
    description: 'Ongoing marketing, content and media work.',
    services: ['digital-marketing', 'writing', 'audio-visual', 'consultancy-design'],
  },
  {
    slug: 'product-build',
    name: 'Product Build',
    description: 'Custom software, mobile apps, AI and blockchain products.',
    services: ['software', 'mobile-apps', 'ai', 'blockchain', 'consultancy-design', 'fde'],
  },
  {
    slug: 'full-service',
    name: 'Full Service',
    description: 'Clients using the whole studio.',
    services: services.map((s) => s.slug),
  },
];
