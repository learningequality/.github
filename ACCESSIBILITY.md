# Accessibility

Learning Equality is committed to digital accessibility for people with disabilities. We are continually improving the experience for everyone, and applying the relevant accessibility standards.

This statement applies to repositories under [@learningequality](https://github.com/learningequality) that do not have an accessibility statement of their own. The [conformance status](#conformance-status) below covers the Kolibri Learning Platform only.

## For contributors

Changes to user interfaces should not introduce new barriers. If you are interested in contributing to development tasks in our project, you will be required to follow these guidelines:

- **Keyboard:** Test that everything you can do with a mouse or touchscreen also works with a keyboard, with a logical tab order and a visible focus indicator.  
- **Screen readers:** Use semantic HTML, meaningful labels, nested heading levels, and alternative text for images. Use ARIA only when semantic HTML is not enough.   
- **Color:** Contrast is at least 4.5:1 for smaller text and 3:1 for large text. Color is never the only way to convey information.  
- **Zoom and screen size:** The app stays functional at up to 200% zoom and on small screens.  
- **Components:** Use [Kolibri Design System](https://design-system.learningequality.org/) components where possible.  
- **Testing:** Test new functionality for accessibility before submitting a pull request. See our [accessibility testing resources](https://kolibri-dev.readthedocs.io/en/develop/manual_testing/a11y_resources/index.html).

## Our approach

We at Learning Equality take the following measures to support accessibility:

- Including accessibility in our core values.  
- Including accessibility in our development practices (through automated code checks, and LLM based skills), the [Kolibri Design System](https://design-system.learningequality.org/accessibility), and our quality assurance processes.  
- Appointing an accessibility point of contact.  
- Providing continual accessibility training for our staff.  
- Assigning clear accessibility roles and responsibilities.  
- Sharing our work through [blog posts](https://blog.learningequality.org/learning-equality-core-values-design-for-everyone-17bc692da009), conference talks, and our community.  
- Supporting multimodal learning resources, such as captioned audio and video with interactive transcripts, and HTML, tagged PDF, and ePUB reading materials.  
- Supporting and training users and partners to [create inclusive learning resources](https://kolibri-studio.readthedocs.io/en/latest/make_inclusive_content.html).

## Conformance status

The [Web Content Accessibility Guidelines (WCAG)](https://www.w3.org/WAI/standards-guidelines/wcag/) define requirements for improving accessibility for people with disabilities, at three levels: A, AA, and AAA.

**The Kolibri Learning Platform is partially conformant with WCAG 2.2 level AA.** Partially conformant means that some parts of the content do not fully conform to the standard.

We have not made a conformance claim for our other projects.

### Additional accessibility considerations

Although our goal for the Kolibri Learning Platform is WCAG 2.2 level AA, we have also applied some level AAA success criteria:

- Images of text are avoided, or used only for decoration.  
- Text can be resized up to 200 percent without assistive technology, and read without horizontal scrolling.  
- Timing is not an essential part of activities, except for non-interactive synchronized media and real-time events.  
- Breadcrumbs show your location.  
- The purpose of each link can be identified from the link text alone.  
- Targets for pointer input are at least 44 by 44 CSS pixels.  
- Content does not restrict the input methods available on a platform.  
- Data you enter is checked for errors, and you can correct them.  
- Some videos have sign language interpretation.

### Assessment approach

Learning Equality assessed the Kolibri Learning Platform by self-evaluation, through automated code checks, manual keyboard navigation testing by developers, and the screen reader testing by an accessibility lead. This assessment is published in November 2026\.

## Technical specifications

Accessibility of the Kolibri Learning Platform relies on these technologies working with your web browser and any assistive technologies or plugins:

- HTML  
- WAI-ARIA  
- CSS  
- JavaScript

These technologies are relied upon for conformance with WCAG.

## Known limitations

Despite our efforts, there may be limitations. Please [tell us](#report-an-accessibility-barrier) about any that are not listed here.

**External open educational resources (OER) may be inaccessible.** Some learning materials are only provided in inaccessible formats, such as a series of videos without captions. We try to remedy this when preparing resources for our library, but often that is not enough. You can:

- Search our library for other, accessible content.  
- Suggest accessible OER sources for us to include.

For reported barriers in Kolibri, see [open issues labeled "TAG: a11y"](https://github.com/learningequality/kolibri/issues?q=is%3Aissue%20state%3Aopen%20label%3A%22TAG%3A%20a11y%22).

**Third-party content and tools may have barriers that we do not control.** Please still tell us about barriers you meet while using our products. Where we can, we will raise them with the provider or look for a workaround.

## Report an accessibility barrier

If something is hard or impossible for you to use, please tell us. You do not need to tell us about any disability. Use whichever option works best for you:

- Email [inclusive@learningequality.org](mailto:inclusive@learningequality.org)  
- Use our [website contact form](https://form.jotform.com/81265885511158)  
- Post on the [Learning Equality Community Forum](https://community.learningequality.org/)  
- Open an issue in the affected repository, such as [Kolibri](https://github.com/learningequality/kolibri/issues/new/choose). Issues are public.

It helps to know the following, but all of it is optional:

- What you were trying to do, and what happened instead  
- The product and version  
- Your device, operating system, and browser  
- Any assistive technology you use, such as a screen reader or magnifier  
- A screenshot or recording  
- How you would like us to reply

Please do not include passwords or personal information, especially about learners, in your report.

If none of these options is accessible to you, contact us in whichever way you can and we will work with you to find another. If you need our reply in a different form, such as written instructions instead of a video, or smaller steps, just ask.

Please allow up to 5 business days for a response.

## Feedback on this statement

If something here is wrong, unclear, or missing, email [inclusive@learningequality.org](mailto:inclusive@learningequality.org) or [open an issue](https://github.com/learningequality/.github/issues).

---

This statement was created using the [W3C Accessibility Statement Generator Tool](https://www.w3.org/WAI/planning/statements/). Last updated December 2026\.
