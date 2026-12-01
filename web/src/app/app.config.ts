import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { ApiReviewStore, ReviewStore, StaticReviewStore } from './review-store';

/** index.html says which mode this build runs in: the public page is static, the Docker setup uses the API. */
const mode = document.querySelector('meta[name="review-mode"]')?.getAttribute('content') === 'api' ? 'api' : 'static';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    { provide: ReviewStore, useClass: mode === 'api' ? ApiReviewStore : StaticReviewStore },
  ],
};
