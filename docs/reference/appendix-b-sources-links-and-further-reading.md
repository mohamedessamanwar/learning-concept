# Appendix B – Sources, Links and Further Reading

### Links you provided (could not be opened by me: X blocks automated access)
- https://x.com/itsmenikhitha/status/2123764170927849625
- https://x.com/boyney123/status/2123332867862196664
- https://x.com/boyney123/status/2123461334624780717

*If you paste the text or save the images from these posts, I can align Parts 6 with their exact structure and diagrams.*

### Public sources used as the reference style for pub/sub and event-driven diagrams
- Salesforce Architects, *Event Driven Architecture Diagrams: Publish/Subscribe L2 and L3* (multiple publishers/subscribers on an event bus; per-subscriber copies with replay IDs): https://architect.salesforce.com/assets/pdf/Event%20Driven%20Architecture%20Diagrams%20-%20Publish%20-%20Subscribe%20L2.pdf and https://architect.salesforce.com/assets/pdf/Event%20Driven%20Architecture%20Diagrams%20-%20Publish%20-%20Subscribe%20L3.pdf
- Salesforce, *Event-Driven Software Architecture* (producers, consumers, channels, event bus, replay): https://developer.salesforce.com/docs/atlas.en-us.platform_events.meta/platform_events/platform_events_intro_architecture.htm
- Microsoft Azure Architecture Center, *Event-driven architecture style* (pub/sub vs. event streaming, broker vs. mediator topologies): https://learn.microsoft.com/en-us/azure/architecture/guide/architecture-styles/event-driven
- Exponent, *Event-Driven and Pub/Sub Architectures* (events vs. commands, queue vs. pub/sub, outbox, lag as the health metric): https://www.tryexponent.com/courses/system-design-interviews/event-driven-pubsub

### Tool documentation referenced in Part 40
- Claude Code GitHub Actions (setup, `anthropics/claude-code-action`, `/install-github-app`): https://code.claude.com/docs/en/github-actions and https://github.com/anthropics/claude-code-action
- GitHub Actions documentation: https://docs.github.com/actions
- Docker Compose, `docker/build-push-action`, `docker/metadata-action`, AWS `configure-aws-credentials` and `amazon-ecr-login` actions: see each project's documentation and verify current versions before use.

*Verify every version-specific setting in this document (library APIs, action versions, container image variables) against current documentation before production use.*

---

