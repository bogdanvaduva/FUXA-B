import { Component, OnInit } from '@angular/core';
import { MatDialog, MatDialogRef as MatDialogRef } from '@angular/material/dialog';
import { HttpClient } from '@angular/common/http';

import { SettingsService } from '../../_services/settings.service';
import { DiagnoseService } from '../../_services/diagnose.service';
import { TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';

import { AlarmsRetentionType, AppSettings, DaqStore, DaqStoreRetentionType, DaqStoreType, MailMessage, SmtpSettings, StoreCredentials, LogsSettings, AlarmsSettings } from '../../_models/settings';
import { Utils } from '../../_helpers/utils';
import { APP_LANGUAGES } from '../../_models/language';
import { EndPointApi } from '../../_helpers/endpointapi';
import { ConfirmDialogComponent } from '../../gui-helpers/confirm-dialog/confirm-dialog.component';
import { environment } from '../../../environments/environment';
import { ScaleSettingsService } from '../../_services/scale-settings.service';
import { ScaleFieldError, ScaleSettingsForm, SCALE_ROLES, checkScaleForm, toRedisBody, toScaleBody, toScaleForm } from '../../_helpers/scale-settings';
import { ServerSettingsService } from '../../_services/server-settings.service';
import { ProjectService } from '../../_services/project.service';
import { LOG_API_LEVELS, OIDC_TOKEN_METHODS, ServerFieldError, ServerSettingsForm, ServerSettingsGroup, checkServerForm, groupChanges, toServerBody, toServerForm } from '../../_helpers/server-settings';

/** Project storage of the server (/api/project-storage) */
interface ProjectStorageSettings {
    type: 'sqlite' | 'postgres';
    postgres: { host?: string, port?: number, database?: string, user?: string, password?: string, schema?: string, ssl?: boolean };
}

@Component({
    selector: 'app-app-settings',
    templateUrl: './app-settings.component.html',
    styleUrls: ['./app-settings.component.scss']
})
export class AppSettingsComponent implements OnInit {

    languageType = APP_LANGUAGES.map(language => ({ ...language }));

    authType = [
		{ text: 'dlg.app-auth-disabled', value: '' },
		{ text: 'dlg.app-auth-expiration-15m', value: '15m' },
		{ text: 'dlg.app-auth-expiration-1h', value: '1h' },
		{ text: 'dlg.app-auth-expiration-3h', value: '3h' },
		{ text: 'dlg.app-auth-expiration-1d', value: '1d' }
	];

    nodeRedAuthModeType = [
        { text: 'dlg.app-settings-node-red-auth-secure', value: 'secure' },
        { text: 'dlg.app-settings-node-red-auth-legacy', value: 'legacy-open' }
    ];

    settings = new AppSettings();
    originalNodeRedEnabled = false;
    originalSwaggerEnabled = false;
    originalSecureEnabled = false;
    authentication = '';
    authenticationTooltip = '';
    authOnlyEditorTooltip = '';
    smtpTesting = false;
    smtpTestAddress = '';
    showPassword = false;

    daqstoreType = DaqStoreType;
    retationType = DaqStoreRetentionType;
    alarmsRetationType = AlarmsRetentionType;
    logsRetationType = DaqStoreRetentionType;
    influxDB18 = Utils.getEnumKey(DaqStoreType, DaqStoreType.influxDB18);

    prjStorage: ProjectStorageSettings = { type: 'sqlite', postgres: {} };
    prjStorageCurrent: any = null;
    prjStoragePasswordSet = false;
    daqPasswordSet = false;
    daqTokenSet = false;
    prjStorageBusy = false;
    prjReader = { user: '', password: '' };
    prjReaderPasswordSet = false;

    // Scaling tab (spec 022): own Save, not sent by OK
    scaleRoles = SCALE_ROLES;
    scaleForm: ScaleSettingsForm = toScaleForm({});
    scaleInfo: any = null;
    scaleErrors: ScaleFieldError[] = [];
    scaleBusy = false;
    scaleLoadError = '';
    scaleTestResult: { ok: boolean, text: string } = null;
    readonly scaleClusterFields = [
        { key: 'heartbeatMs', path: 'scale.heartbeatMs', label: 'dlg.app-settings-scale-heartbeat' },
        { key: 'commandTimeoutMs', path: 'scale.commandTimeoutMs', label: 'dlg.app-settings-scale-command-timeout' },
        { key: 'shardLeaseSeconds', path: 'scale.shardLeaseSeconds', label: 'dlg.app-settings-scale-shard-lease' },
        { key: 'rebalanceMinIntervalSec', path: 'scale.rebalanceMinIntervalSec', label: 'dlg.app-settings-scale-rebalance' }
    ];
    readonly scaleStreamFields = [
        { key: 'streamValues', path: 'scale.streamMaxLen.values', label: 'dlg.app-settings-scale-stream-values' },
        { key: 'streamEvents', path: 'scale.streamMaxLen.events', label: 'dlg.app-settings-scale-stream-events' },
        { key: 'streamCommands', path: 'scale.streamMaxLen.commands', label: 'dlg.app-settings-scale-stream-commands' }
    ];
    readonly scalePerfFields = [
        { key: 'windowMs', path: 'liveValues.windowMs', label: 'dlg.app-settings-scale-window' },
        { key: 'maxSamples', path: 'daqQueue.maxSamples', label: 'dlg.app-settings-scale-daq-max' },
        { key: 'flushMs', path: 'daqQueue.flushMs', label: 'dlg.app-settings-scale-daq-flush' },
        { key: 'batchSize', path: 'daqQueue.batchSize', label: 'dlg.app-settings-scale-daq-batch' }
    ];

    // Server, Availability and Single sign-on tabs (spec 023): own Save per tab, not sent by OK
    logApiLevels = LOG_API_LEVELS;
    oidcTokenMethods = OIDC_TOKEN_METHODS;
    refreshExpirations = ['12h', '1d', '7d', '30d'];
    serverForm: ServerSettingsForm = toServerForm({});
    serverInfo: any = null;
    serverErrors: ServerFieldError[] = [];
    serverBusy = false;
    serverLoadError = '';
    projectChoices: string[] = [];
    readonly serverRateFields = [
        { key: 'apiRateLimitWindowMs', label: 'dlg.app-settings-server-api-window' },
        { key: 'apiRateLimitMax', label: 'dlg.app-settings-server-api-max' },
        { key: 'authRateLimitWindowMs', label: 'dlg.app-settings-server-auth-window' },
        { key: 'authRateLimitMax', label: 'dlg.app-settings-server-auth-max' }
    ];

    constructor(private settingsService: SettingsService,
        private diagnoseService: DiagnoseService,
        private translateService: TranslateService,
        private toastr: ToastrService,
        private http: HttpClient,
        private dialog: MatDialog,
        private scaleSettingsService: ScaleSettingsService,
        private serverSettingsService: ServerSettingsService,
        private projectService: ProjectService,
        public dialogRef: MatDialogRef<AppSettingsComponent>) { }

    ngOnInit() {
        this.settings = JSON.parse(JSON.stringify(this.settingsService.getSettings()));
        for (let i = 0; i < this.languageType.length; i++) {
            this.languageType[i].text = this.translateService.instant(this.languageType[i].text);
        }
        for (let i = 0; i < this.authType.length; i++) {
            this.authType[i].text = this.translateService.instant(this.authType[i].text);
        }
        for (let i = 0; i < this.nodeRedAuthModeType.length; i++) {
            this.nodeRedAuthModeType[i].text = this.translateService.instant(this.nodeRedAuthModeType[i].text);
        }
        this.translateService.get('dlg.app-auth-tooltip').subscribe((txt: string) => { this.authenticationTooltip = txt; });
        this.translateService.get('dlg.app-settings-auth-only-editor-tooltip').subscribe((txt: string) => { this.authOnlyEditorTooltip = txt; });

        if (this.settings.secureEnabled) {
            this.authentication = this.settings.tokenExpiresIn;
        }
        this.originalSecureEnabled = this.settings.secureEnabled;
        // refresh-cookie sign-in (spec 023 FR-4): the server's default expiration is 7d
        if (!this.settings.refreshTokenExpiresIn) {
            this.settings.refreshTokenExpiresIn = '7d';
        }
        if (!this.refreshExpirations.includes(String(this.settings.refreshTokenExpiresIn))) {
            this.refreshExpirations = [String(this.settings.refreshTokenExpiresIn)].concat(this.refreshExpirations);
        }
        if (Utils.isNullOrUndefined(this.settings.broadcastAll)) {
            this.settings.broadcastAll = true;
        }
        if (Utils.isNullOrUndefined(this.settings.lazyViewLoading)) {
            this.settings.lazyViewLoading = false;
        }
        if (Utils.isNullOrUndefined(this.settings.logFull)) {
            this.settings.logFull = false;
        }
        if (!this.settings.smtp) {
            this.settings.smtp = new SmtpSettings();
        }
        this.settings.daqstore = this.settings.daqstore || new DaqStore();
        if (!this.settings.daqstore.credentials) {
            this.settings.daqstore.credentials = new StoreCredentials();
        }
        // as the project storage: the saved password/token is not sent, an empty field keeps it
        this.daqPasswordSet = !!this.settings.daqstore.credentials.passwordSet;
        this.daqTokenSet = !!this.settings.daqstore.credentials.tokenSet;
        delete this.settings.daqstore.credentials.passwordSet;
        delete this.settings.daqstore.credentials.tokenSet;
        if (!this.settings.alarms) {
            this.settings.alarms = new AlarmsSettings();
        }
        if (!this.settings.logs) {
            this.settings.logs = new LogsSettings();
        }
        if (Utils.isNullOrUndefined(this.settings.nodeRedEnabled)) {
            this.settings.nodeRedEnabled = false;
        }
        this.originalNodeRedEnabled = this.settings.nodeRedEnabled;
        if (Utils.isNullOrUndefined(this.settings.nodeRedAuthMode)) {
            this.settings.nodeRedAuthMode = 'secure';
        }

        if (Utils.isNullOrUndefined(this.settings.swaggerEnabled)) {
            this.settings.swaggerEnabled = false;
        }
        this.originalSwaggerEnabled = this.settings.swaggerEnabled;
        this.loadPrjStorage();
        this.loadScale();
        this.loadServer();
    }

    private loadServer() {
        if (!environment.serverEnabled) {
            return;
        }
        this.serverSettingsService.get().subscribe(result => {
            this.applyServerAnswer(result);
            this.serverLoadError = '';
        }, err => {
            this.serverInfo = null;
            this.serverLoadError = err?.error?.message || err?.message || 'Not available';
        });
    }

    private applyServerAnswer(result: any) {
        this.serverInfo = result;
        this.serverForm = toServerForm(result?.settings);
        this.serverErrors = [];
        const open = result?.openProject ?? '';
        const known: string[] = (result?.projects || []).filter((name: string) => name !== open);
        this.projectChoices = known.concat(this.serverForm.runtimeProjects.filter(name => !known.includes(name)));
    }

    /** message of a field of the Server, Availability or Single sign-on tab */
    serverError(field: string): string {
        return this.serverErrors.filter(e => e.field === field).map(e => e.message).join('; ');
    }

    /** the settings of a tab waiting for a restart */
    serverChanges(group: ServerSettingsGroup): string {
        return groupChanges(this.serverInfo?.changes || [], group).join(', ');
    }

    serverEnvText(): string {
        const env = this.serverInfo?.env || {};
        return Object.keys(env).map(key => `${key}=${env[key]}`).join(', ');
    }

    /** a project of runtimeProjects that is not in the store */
    isUnknownProject(name: string): boolean {
        return !(this.serverInfo?.projects || []).includes(name);
    }

    onRuntimeProjectToggle(name: string, checked: boolean) {
        const list = this.serverForm.runtimeProjects.filter(item => item !== name);
        this.serverForm.runtimeProjects = checked ? list.concat([name]) : list;
    }

    projectLabel(name: string): string {
        return name || this.translateService.instant('dlg.app-settings-availability-default-project');
    }

    onServerSave(group: ServerSettingsGroup) {
        this.serverErrors = checkServerForm(this.serverForm, group);
        if (this.serverErrors.length) {
            this.notifyError(this.translateService.instant('msg.server-settings-invalid'));
            return;
        }
        this.serverBusy = true;
        this.serverSettingsService.save(toServerBody(this.serverForm, group)).subscribe(result => {
            this.serverBusy = false;
            // the other tabs keep what is typed in them
            const typed = this.serverForm;
            this.applyServerAnswer(result);
            if (group !== 'server') {
                const saved = this.serverForm;
                this.serverForm = Object.assign({}, typed, group === 'availability'
                    ? { haEnabled: saved.haEnabled, haNode: saved.haNode, haLeaseSeconds: saved.haLeaseSeconds, runtimeProjects: saved.runtimeProjects }
                    : { oidc: saved.oidc });
            } else {
                const saved = this.serverForm;
                this.serverForm = Object.assign({}, saved, {
                    haEnabled: typed.haEnabled, haNode: typed.haNode, haLeaseSeconds: typed.haLeaseSeconds,
                    runtimeProjects: typed.runtimeProjects, oidc: typed.oidc
                });
            }
            const key = groupChanges(result?.changes || [], group).length ? 'msg.server-settings-saved-restart' : 'msg.server-settings-saved';
            this.toastr.success(this.translateService.instant(key), '', { timeOut: 8000, closeButton: true });
        }, err => {
            this.serverBusy = false;
            this.serverErrors = err?.error?.errors || [];
            this.notifyError(err?.error?.message || err?.message || 'Save failed');
        });
    }

    private loadScale() {
        if (!environment.serverEnabled) {
            return;
        }
        this.scaleSettingsService.get().subscribe(result => {
            this.applyScaleAnswer(result);
            this.scaleLoadError = '';
        }, err => {
            this.scaleInfo = null;
            this.scaleLoadError = err?.error?.message || err?.message || 'Not available';
        });
    }

    private applyScaleAnswer(result: any) {
        this.scaleInfo = result;
        this.scaleForm = toScaleForm(result?.settings);
        this.scaleErrors = [];
    }

    /** message of a field of the Scaling tab, from the checks of the form or the answer of the server */
    scaleError(field: string): string {
        return this.scaleErrors.filter(e => e.field === field).map(e => e.message).join('; ');
    }

    scaleEnvText(): string {
        const env = this.scaleInfo?.env || {};
        return Object.keys(env).map(key => `${key}=${env[key]}`).join(', ');
    }

    onScaleTestRedis() {
        this.scaleErrors = checkScaleForm(this.scaleForm, true);
        this.scaleTestResult = null;
        if (this.scaleErrors.length) {
            return;
        }
        this.scaleBusy = true;
        this.scaleSettingsService.testRedis(toRedisBody(this.scaleForm)).subscribe(result => {
            this.scaleBusy = false;
            this.scaleTestResult = { ok: true, text: this.translateService.instant('msg.scale-redis-test-ok', { value: result?.redis || '', ms: result?.ms ?? 0 }) };
        }, err => {
            this.scaleBusy = false;
            this.scaleErrors = err?.error?.errors || [];
            this.scaleTestResult = { ok: false, text: err?.error?.message || err?.message || 'Redis test failed' };
        });
    }

    onScaleSave() {
        this.scaleErrors = checkScaleForm(this.scaleForm);
        this.scaleTestResult = null;
        if (this.scaleErrors.length) {
            this.notifyError(this.translateService.instant('msg.scale-settings-invalid'));
            return;
        }
        this.scaleBusy = true;
        this.scaleSettingsService.save(toScaleBody(this.scaleForm)).subscribe(result => {
            this.scaleBusy = false;
            this.applyScaleAnswer(result);
            const key = result?.restartRequired ? 'msg.scale-settings-saved-restart' : 'msg.scale-settings-saved';
            this.toastr.success(this.translateService.instant(key), '', { timeOut: 8000, closeButton: true });
        }, err => {
            this.scaleBusy = false;
            this.scaleErrors = err?.error?.errors || [];
            this.notifyError(err?.error?.message || err?.message || 'Save failed');
        });
    }

    private loadPrjStorage() {
        if (!environment.serverEnabled) {
            return;
        }
        this.http.get<any>(EndPointApi.getURL() + '/api/project-storage').subscribe(result => {
            this.prjStorageCurrent = result?.current;
            const postgres = Object.assign({}, result?.settings?.postgres || {});
            this.prjStoragePasswordSet = !!postgres.passwordSet;
            delete postgres.passwordSet;
            this.prjReader = { user: postgres.reader?.user || '', password: '' };
            this.prjReaderPasswordSet = !!postgres.reader?.passwordSet;
            delete postgres.reader;
            this.prjStorage = { type: result?.current?.type || result?.settings?.type || 'sqlite', postgres: Object.assign(postgres, { password: '' }) };
        }, err => {
            this.prjStorageCurrent = null;
        });
    }

    /**
     * The project storage in use is PostgreSQL: the DAQ can use its connection (spec 005)
     */
    isPrjStoragePostgres(): boolean {
        return this.prjStorageCurrent?.type === 'postgres';
    }

    prjStorageCurrentText(): string {
        const current = this.prjStorageCurrent;
        if (!current) {
            return '-';
        }
        if (current.type === 'postgres') {
            return `PostgreSQL ${current.user}@${current.host}:${current.port}/${current.database}` + (current.schema ? ` (${current.schema})` : '');
        }
        return `SQLite ${current.file || ''}`;
    }

    private prjStorageTargetText(): string {
        if (this.prjStorage.type === 'postgres') {
            const pg = this.prjStorage.postgres;
            return `PostgreSQL ${pg.user || ''}@${pg.host || 'localhost'}:${pg.port || 5432}/${pg.database || ''}`;
        }
        return 'SQLite';
    }

    isPrjStorageSwitchReady(): boolean {
        if (this.prjStorageBusy || !this.prjStorageCurrent || this.prjStorage.type === this.prjStorageCurrent.type) {
            return false;
        }
        if (this.prjStorage.type === 'postgres') {
            const pg = this.prjStorage.postgres;
            return !!(pg.host && pg.database && pg.user);
        }
        return true;
    }

    onPrjStorageTest() {
        this.prjStorageBusy = true;
        this.http.post<any>(EndPointApi.getURL() + '/api/project-storage/test', this.prjStorage).subscribe(result => {
            this.prjStorageBusy = false;
            let msg = this.translateService.instant('msg.prjstorage-test-success');
            if (result && result.project !== undefined) {
                msg += '. ' + (result.project
                    ? this.translateService.instant('msg.prjstorage-test-project', { views: result.project.views, devices: result.project.devices })
                    : this.translateService.instant('msg.prjstorage-test-no-project'));
            }
            this.toastr.success(msg, '', { timeOut: 8000, closeButton: true });
        }, err => {
            this.prjStorageBusy = false;
            this.notifyError(err?.error?.message || err?.message || 'Connection failed');
        });
    }

    onPrjReaderSave() {
        this.prjStorageBusy = true;
        this.http.post<any>(EndPointApi.getURL() + '/api/project-storage/reader', this.prjReader).subscribe(result => {
            this.prjStorageBusy = false;
            this.prjReaderPasswordSet = !!result?.settings?.postgres?.reader?.passwordSet;
            this.prjReader.password = '';
            this.toastr.success(this.translateService.instant('msg.prjstorage-reader-saved'));
        }, err => {
            this.prjStorageBusy = false;
            this.notifyError(err?.error?.message || err?.message || 'Reader login failed');
        });
    }

    /**
     * Switch the project storage: copy the current project to it ('copy') or use the project already in it ('use')
     */
    onPrjStorageSwitch(mode: 'copy' | 'use' = 'copy') {
        const target = this.prjStorageTargetText();
        const confirmKey = mode === 'use' ? 'msg.prjstorage-use-confirm' : 'msg.prjstorage-switch-confirm';
        const confirm = this.dialog.open(ConfirmDialogComponent, {
            data: { msg: this.translateService.instant(confirmKey, { value: target, current: this.prjStorageCurrentText() }) },
            position: { top: '60px' }
        });
        confirm.afterClosed().subscribe(ok => {
            if (!ok) {
                return;
            }
            this.prjStorageBusy = true;
            this.http.post<any>(EndPointApi.getURL() + '/api/project-storage/switch', { ...this.prjStorage, mode: mode }).subscribe(result => {
                this.prjStorageBusy = false;
                const successKey = result?.used ? 'msg.prjstorage-use-success' : 'msg.prjstorage-switch-success';
                let msg = this.translateService.instant(successKey, { value: target, rows: result?.rows ?? 0 });
                if (result?.backup) {
                    msg += ' ' + this.translateService.instant('msg.prjstorage-switch-backup', { value: result.backup });
                }
                this.toastr.success(msg, '', { timeOut: 8000, closeButton: true });
                this.loadPrjStorage();
                // bSCADA: the project now comes from the other storage (the other clients get 'project-changed')
                this.projectService.reload();
            }, err => {
                this.prjStorageBusy = false;
                this.toastr.error(err?.error?.message || err?.message || 'Switch failed', '', { disableTimeOut: true, closeButton: true });
            });
        });
    }

    onNoClick() {
        this.dialogRef.close();
    }

    onOkClick() {
        if (this.authentication && !this.originalSecureEnabled && (!this.settings.secretCode || !this.settings.secretCode.length)) {
            let msg = this.translateService.instant('msg.secret-code-required');
            this.notifyError(msg);
            return;
        }
        this.settings.secureEnabled = (this.authentication) ? true : false;
        this.settings.tokenExpiresIn = this.authentication;
        if (this.settingsService.setSettings(this.settings)) {
            this.settingsService.saveSettings();
        }
        this.dialogRef.close();
    }

    onLanguageChange(language) {
        this.settings.language = language;
    }

    onAlarmsClear() {
        this.settingsService.clearAlarms(true);
    }

    onSmtpTest() {
        this.smtpTesting = true;
        let msg = <MailMessage>{ from: this.settings.smtp.mailsender || this.settings.smtp.username, to: this.smtpTestAddress, subject: 'bSCADA', text: 'TEST' };
        this.diagnoseService.sendMail(msg, this.settings.smtp).subscribe(() => {
            this.smtpTesting = false;
            var msg = '';
            this.translateService.get('msg.sendmail-success').subscribe((txt: string) => { msg = txt; });
            this.toastr.success(msg);
        }, error => {
            this.smtpTesting = false;
            if (error.message) {
                this.notifyError(error.message);
            } else {
                var msg = '';
                this.translateService.get('msg.sendmail-error').subscribe((txt: string) => { msg = txt; });
                this.notifyError(msg);
            }
        });
    }

    isSmtpTestReady() {
        if (this.smtpTesting) {
            return false;
        }
        if (!this.settings.smtp.host || !this.settings.smtp.host.length) {
            return false;
        }
        if (!this.settings.smtp.port) {
            return false;
        }
        if (!this.smtpTestAddress || !this.smtpTestAddress.length) {
            return false;
        }
        return true;
    }

    keyDownStopPropagation(event) {
        event.stopPropagation();
    }

    private notifyError(error: string) {
        this.toastr.error(error, '', {
            timeOut: 3000,
            closeButton: true
            // disableTimeOut: true
        });
    }
}
