// macOS smoke host only. The page under test is the same local, hash-bound
// document a person opens. No Safari automation preference or network listener.
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

static void tick(void) {
    @autoreleasepool {
        NSEvent *event = [NSApp nextEventMatchingMask:NSEventMaskAny
            untilDate:[NSDate dateWithTimeIntervalSinceNow:0.01]
            inMode:NSDefaultRunLoopMode dequeue:YES];
        if (event) [NSApp sendEvent:event];
        [NSApp updateWindows];
    }
}

static id evaluate(WKWebView *view, NSString *expression) {
    __block BOOL done = NO;
    __block id result = nil;
    [view evaluateJavaScript:expression completionHandler:^(id value, NSError *error) {
        if (error) exit(2);
        result = value;
        done = YES;
    }];
    while (!done) tick(); // Parent bounds the lifetime of this process.
    return result;
}

// Window ordering and resize events can consume several ticks without
// wall time passing. Wait only between jobs. A stopped job stays stopped.
static BOOL visible(WKWebView *view) {
    NSTimeInterval until = NSProcessInfo.processInfo.systemUptime + 5;
    while ([evaluate(view, @"document.hidden") boolValue]) {
        if (NSProcessInfo.processInfo.systemUptime >= until) {
            fprintf(stderr, "Lab window hidden. Keep the temporary window visible.\n");
            return NO;
        }
        tick();
    }
    return YES;
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 2) return 1;
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
        [NSApp finishLaunching];
        WKWebViewConfiguration *config = [WKWebViewConfiguration new];
        config.websiteDataStore = [WKWebsiteDataStore nonPersistentDataStore];
        config.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeAll;
        WKWebView *view = [[WKWebView alloc] initWithFrame:NSMakeRect(0,0,390,844)
                                            configuration:config];
        // A detached view is hidden. Use a visible temporary window so the
        // normal visibility guard remains active and no settings change.
        NSWindow *window = [[NSWindow alloc] initWithContentRect:view.frame
            styleMask:NSWindowStyleMaskTitled backing:NSBackingStoreBuffered defer:NO];
        window.title = @"Together Meet · Offline WebKit check";
        window.contentView = view;
        [window center];
        [NSApp activate];
        [window makeKeyAndOrderFront:nil];
        NSURL *page = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[1]]];
        [view loadFileURL:page allowingReadAccessToURL:page];
        while (view.loading) tick();
        if (![evaluate(view, @"location.protocol==='file:' && !!document.getElementById('run').onclick")
              boolValue]) return 3;

        for (NSValue *size in @[[NSValue valueWithSize:NSMakeSize(320,650)],
                                [NSValue valueWithSize:NSMakeSize(1180,820)],
                                [NSValue valueWithSize:NSMakeSize(820,1180)]]) {
            [window setContentSize:size.sizeValue];
            tick();
            NSDictionary *layout = evaluate(view, @"({width:innerWidth,body:document.documentElement.scrollWidth})");
            if ([layout[@"width"] intValue] != size.sizeValue.width ||
                [layout[@"body"] intValue] > size.sizeValue.width) return 4;
        }
        if (!visible(view)) return 6;
        if ([evaluate(view, @"document.getElementById('trace').disabled") boolValue]) {
            fprintf(stderr,"Check unavailable (%s)\n", [evaluate(view, @"document.visibilityState") UTF8String]);
            return 6;
        }
        evaluate(view, @"document.getElementById('trace').click()");
        NSString *busy = @"document.getElementById('export').disabled";
        while ([evaluate(view, busy) boolValue]) tick();
        if (!visible(view)) return 6;
        evaluate(view, @"document.getElementById('timing').click()");
        while ([evaluate(view, busy) boolValue]) tick();
        NSMutableArray *skipped = [NSMutableArray array];
        for (int i = 0; i < 5; i++) {
            evaluate(view, [NSString stringWithFormat:
                @"document.getElementById('codec').selectedIndex=%d;"
                 "document.getElementById('codec').dispatchEvent(new Event('change'))", i]);
            if (!visible(view)) return 6;
            if ([evaluate(view, @"document.getElementById('run').disabled") boolValue]) {
                [skipped addObject:evaluate(view, @"document.getElementById('codec').value")];
                continue;
            }
            evaluate(view, @"document.getElementById('run').click()");
            while ([evaluate(view, busy) boolValue]) tick();
        }
        if (!visible(view)) return 6;
        evaluate(view, @"document.getElementById('suite').click()");
        while ([evaluate(view, busy) boolValue]) tick();
        if ([evaluate(view, @"performance.getEntriesByType('resource').length") integerValue]) return 7;
        NSMutableDictionary *report = [evaluate(view, @"document.getElementById('export').click();"
            "JSON.parse(document.getElementById('report').value)") mutableCopy];
        if (!report.count) return 5;
        report[@"skipped"] = skipped;
        if (![skipped containsObject:@"vp8"]) {
            if (!visible(view)) return 6;
            evaluate(view, @"document.getElementById('clear').click();"
                "document.getElementById('codec').value='vp8';"
                "document.getElementById('mode').value='paced';"
                "document.getElementById('mode').dispatchEvent(new Event('change'));"
                "document.getElementById('run').click()");
            while ([evaluate(view, busy) boolValue]) tick();
            report[@"paced"] = evaluate(view, @"document.getElementById('export').click();"
                "JSON.parse(document.getElementById('report').value).results[0]");
            if ([evaluate(view, @"performance.getEntriesByType('resource').length") integerValue]) return 7;
        }
        NSData *json = [NSJSONSerialization dataWithJSONObject:report options:0 error:nil];
        fwrite(json.bytes, 1, json.length, stdout);
        [view stopLoading];
        [window orderOut:nil];
    }
    return 0;
}
