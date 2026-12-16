import { Injectable } from '@angular/core';
import { ProjectService } from './project.service';
import { Language, LANGUAGE_TEXT_KEY_PREFIX, Languages, LanguageText } from '../_models/language';
import { BehaviorSubject } from 'rxjs';
import { UserInfo } from '../users/user-edit/user-edit.component';
import { AuthService } from './auth.service';

const FALLBACK_LANGUAGE: Language = { id: 'EN', name: 'English' };

@Injectable({
    providedIn: 'root'
})
export class LanguageService {
    localStorageItem = 'currentLanguage';
    languages: Languages;
    languageConfig: LanguageConfiguration;
    languageConfig$ = new BehaviorSubject<LanguageConfiguration>(null);

    constructor(
        public projectService: ProjectService,
        private authService: AuthService
    ) {
        this.projectService.onLoadHmi.subscribe(() => this.load());
        // bSCADA: onLoadHmi does not replay; a service created after the project was loaded
        // (lab, a view opened later) would otherwise never know the languages
        if (this.projectService.getLanguages()) {
            this.load();
        }
    }

    /**
     * Picks the current language: the one chosen in the header (if it still exists),
     * else the language of the user, else the project default.
     */
    private load(): void {
        this.languages = this.projectService.getLanguages();
        const user = this.authService.getUser();
        const current = this.getLanguage(this.getStorageLanguage()?.id)
            || this.getLanguage(new UserInfo(user?.info).languageId)
            || this.languages?.default
            || FALLBACK_LANGUAGE;
        this.languageConfig = { ...this.languages, currentLanguage: current };
        this.languageConfig$.next(this.languageConfig);
    }

    /** Language chosen in the header: remembered for this user on this browser. */
    setCurrentLanguage(lang: Language): void {
        const username = this.authService.getUser()?.username || '';
        this.languageConfig = { ...(this.languageConfig || this.languages), currentLanguage: lang };
        this.languageConfig$.next(this.languageConfig);
        localStorage.setItem(`${this.localStorageItem}-${username}`, JSON.stringify(lang));
    }

    private getStorageLanguage(): Language {
        const username = this.authService.getUser()?.username || '';
        try {
            return JSON.parse(localStorage.getItem(`${this.localStorageItem}-${username}`));
        } catch {
            return null;
        }
    }

    getTranslation(textKey: string): string {
        if (!textKey || !textKey.startsWith(LANGUAGE_TEXT_KEY_PREFIX)) {
            return null;
        }
        // read from the project each time: texts edited in the editor apply without a reload
        const name = textKey.substring(LANGUAGE_TEXT_KEY_PREFIX.length);
        const text: LanguageText = (this.projectService.getTexts() || []).find(t => t.name === name);
        if (!text) {
            return null;
        }
        const languageId = this.languageConfig?.currentLanguage?.id;
        return (languageId && text.translations?.[languageId]) || text.value;
    }

    getLanguage(id: string): Language {
        if (!id) {
            return null;
        }
        if (this.languages?.default?.id === id) {
            return this.languages.default;
        }
        return this.languages?.options?.find(lang => lang.id === id) || null;
    }
}

export interface LanguageConfiguration extends Languages {
    currentLanguage: Language;
}
