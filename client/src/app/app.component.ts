import { Component, OnInit, AfterViewInit, OnDestroy, ViewChild, ChangeDetectorRef, Inject } from '@angular/core';
import { DOCUMENT, Location } from '@angular/common';
import { NavigationEnd, Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { Observable, Subject, Subscription, combineLatest, filter, fromEvent, map, merge, of, startWith, switchMap, takeUntil, timer } from 'rxjs';

import { environment } from '../environments/environment';

import { ProjectService } from './_services/project.service';
import { AuthService } from './_services/auth.service';
import { SettingsService } from './_services/settings.service';
import { UserGroups } from './_models/user';
import { AppService } from './_services/app.service';
import { HeartbeatService } from './_services/heartbeat.service';
import { HmiService } from './_services/hmi.service';
import { DialogDragService } from './_services/dialog-drag.service';
import { DEVICE_READONLY } from './_models/hmi';

const editorModeRouteKey = ['/editor', '/device', '/messages', '/language', '/users', '/userRoles', '/notifications', '/scripts', '/recipes', '/reports', '/materials', '/logs', '/events', '/mapsLocations', '/arMarkers', '/flows', '/apikeys', '/plugins'];

@Component({
	selector: 'app-root',
	templateUrl: './app.component.html',
	styleUrls: ['./app.component.scss']
})

export class AppComponent implements OnInit, AfterViewInit, OnDestroy {
	title = 'app';
	location: Location;
	showdev = false;
	isLoading = false;
	editorMode = false;
	serverErrorBanner$!: Observable<boolean>;

	@ViewChild('fabmenu', {static: false}) fabmenu: any;

	private subscriptionLoad!: Subscription;
	private subscriptionShowLoading!: Subscription;
	private destroy$ = new Subject<void>();
    private securityEnabled = false;

	constructor(@Inject(DOCUMENT) private document: Document,
		private router: Router,
		private appService: AppService,
		private projectService: ProjectService,
		private settingsService: SettingsService,
		private translateService: TranslateService,
		private authService: AuthService,
		private heartbeatService: HeartbeatService,
		private cdr: ChangeDetectorRef,
		private hmiService: HmiService,
		dialogDrag: DialogDragService,
		location: Location
	) {
		this.location = location;
		// every dialog moves by its title, header or frame (docs/specs/024-draggable-dialogs)
		dialogDrag.start();
	}

	ngOnInit() {
		console.log(`bSCADA v${environment.version}`);
		this.heartbeatService.startHeartbeatPolling();

		// capture events for the token refresh
		const activity$ = merge(
			fromEvent(document, 'click'),
			fromEvent(document, 'touchstart')
		);
		activity$.pipe(
			takeUntil(this.destroy$)
		).subscribe(() => this.heartbeatService.setActivity(true));

		const urlWithoutParams = this.router.url.split('?')[0];
		this.editorMode = editorModeRouteKey.includes(urlWithoutParams) && this.router.url.indexOf(DEVICE_READONLY) < 0;
		this.router.events.pipe(
			filter(val => val instanceof NavigationEnd),
			takeUntil(this.destroy$)
		).subscribe((routeKey: NavigationEnd) => {
			const url = routeKey.url.split('?')[0];
			this.editorMode = editorModeRouteKey.includes(url) && routeKey.url.indexOf(DEVICE_READONLY) < 0;
		});


		this.serverErrorBanner$ = combineLatest([
			this.hmiService.onServerConnection$,
			this.authService.currentUser$
		]).pipe(
			switchMap(([connectionStatus, userProfile]) =>
				merge(
					of(false),
					timer(35000).pipe(map(() => (this.securityEnabled && !userProfile) ? false : true)),
				).pipe (
					startWith(false),
				)
			),
			takeUntil(this.destroy$)
		);
	}

	ngAfterViewInit() {
		try {
			this.settingsService.init();
			let hmi = this.projectService.getHmi();
			if (hmi) {
				this.checkSettings();
			}
			this.subscriptionLoad = this.projectService.onLoadHmi.subscribe(load => {
				this.checkSettings();
				this.applyCustomCss();
			}, error => {
				console.error('Error loadHMI');
			});
			// define user groups text
			this.translateService.get('general.usergroups').subscribe((txt: string) => {
				let grpLabels = txt.split(',');
				if (grpLabels && grpLabels.length > 0) {
					for (let i = 0; i < grpLabels.length && i < UserGroups.Groups.length; i++) {
						UserGroups.Groups[i].label = grpLabels[i];
					}
				}
			});
			// show loading manager
			this.subscriptionShowLoading = this.appService.onShowLoading.subscribe(show => {
				this.isLoading = show;
				this.cdr.detectChanges();
			}, error => {
				this.isLoading = false;
				console.error('Error to show loading');
			});
		}
		catch (err) {
			console.error(err);
		}

	}

	ngOnDestroy() {
		try {
			if (this.subscriptionLoad) {
				this.subscriptionLoad.unsubscribe();
			}
			if (this.subscriptionShowLoading) {
				this.subscriptionShowLoading.unsubscribe();
			}
		} catch (e) {
		}
		this.destroy$.next();
		this.destroy$.complete();
	}

	applyCustomCss() {
		let hmi = this.projectService.getHmi();
		if (hmi?.layout?.customStyles) {
			const style = this.document.createElement('style');
			style.textContent = hmi.layout.customStyles;
			this.document.head.appendChild(style);
		}
	}

	checkSettings() {
		let hmi = this.projectService.getHmi();
		if (hmi && hmi.layout && hmi.layout.showdev === false) {
			this.showdev = false;
		} else {
			this.showdev = true;
		}
		this.securityEnabled = this.projectService.isSecurityEnabled();
	}

	isHidden() {
		const urlEnd = this.location.path();
		if (!urlEnd || urlEnd.startsWith('/home') || urlEnd === '/lab' || this.isArViewRoute(urlEnd)) {
			return true;
		}
		return false;
	}

    isLoggedIn() {
        return this.authService.isLoggedIn();
    }

	getClass() {
		const route = this.location.path();
		if (route.startsWith('/view')) {
            return 'work-void';
        }
		if (this.isArViewRoute(route)) {
            return 'work-void';
        }
		return (this.isHidden()) ? 'work-home' : 'work-editor';
	}

    showDevNavigation() {
        const route = this.location.path();
        if (route.startsWith('/view') || this.isArViewRoute(route)) {
            return false;
        }
        return this.showdev;
    }

    private isArViewRoute(route: string): boolean {
        return route === '/ar' || route.startsWith('/ar?');
    }

	onGoTo(goto: string) {
		this.router.navigate([goto]);
		this.fabmenu.toggle();
		//TODO!
        if (!this.location.path().includes(goto) && ['home', 'lab'].indexOf(goto) !== -1) {
			if (goto === 'lab') {
				this.router.navigate(['']);
				setTimeout(() => {
					this.router.navigate([goto]);
				}, 0);
			}
		}
	}
}
