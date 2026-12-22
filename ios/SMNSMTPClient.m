#import "SMNSMTPClient.h"

NSString *const SMNErrorDomain = @"SmtpMailerNext";
NSString *const SMNErrorCodeKey = @"SMNErrorCode";

NSError *SMNMakeError(NSString *code, NSString *message)
{
  return [NSError errorWithDomain:SMNErrorDomain
                             code:0
                         userInfo:@{SMNErrorCodeKey : code, NSLocalizedDescriptionKey : message}];
}

static NSString *SMNBase64(NSString *s)
{
  return [[s dataUsingEncoding:NSUTF8StringEncoding] base64EncodedStringWithOptions:0];
}

/// Maps a networking NSError to one of our JS error codes.
static NSError *SMNWrapNetworkError(NSError *e, NSString *context)
{
  NSString *code = @"E_CONNECTION";
  NSString *detail = e.localizedDescription;
  NSError *cur = e;
  while (cur) {
    NSInteger c = cur.code;
    if ([cur.domain isEqualToString:NSURLErrorDomain]) {
      if (c == NSURLErrorTimedOut) code = @"E_TIMEOUT";
      else if (c <= NSURLErrorSecureConnectionFailed && c >= NSURLErrorClientCertificateRequired) code = @"E_TLS";
      else if (c == NSURLErrorServerCertificateUntrusted || c == NSURLErrorServerCertificateHasBadDate ||
               c == NSURLErrorServerCertificateHasUnknownRoot || c == NSURLErrorServerCertificateNotYetValid) code = @"E_TLS";
      else if (c == NSURLErrorCannotFindHost || c == NSURLErrorDNSLookupFailed) detail = @"could not resolve host";
    } else if ([cur.domain isEqualToString:NSOSStatusErrorDomain] ||
               [cur.domain isEqualToString:(__bridge NSString *)kCFErrorDomainCFNetwork]) {
      if (c <= -9800 && c >= -9899) code = @"E_TLS"; // errSSL* / errSecure* range
      else if (c == kCFHostErrorHostNotFound || c == kCFHostErrorUnknown) detail = @"could not resolve host";
    } else if ([cur.domain isEqualToString:NSPOSIXErrorDomain] && c == ETIMEDOUT) {
      code = @"E_TIMEOUT";
    }
    cur = cur.userInfo[NSUnderlyingErrorKey];
  }
  return SMNMakeError(code, [NSString stringWithFormat:@"%@: %@", context, detail]);
}

@interface SMNSMTPClient () <NSURLSessionTaskDelegate>
@end

@implementation SMNSMTPClient {
  NSString *_host;
  NSInteger _port;
  SMNSecurity _security;
  NSTimeInterval _timeout;
  BOOL _allowInvalidCertificates;
  NSString *_clientHostname;

  NSURLSession *_session;
  NSURLSessionStreamTask *_task;
  NSMutableData *_buffer;
  NSSet<NSString *> *_extensions;
  NSSet<NSString *> *_authMechanisms;
  BOOL _connected;
}

- (instancetype)initWithHost:(NSString *)host
                        port:(NSInteger)port
                    security:(SMNSecurity)security
                     timeout:(NSTimeInterval)timeout
    allowInvalidCertificates:(BOOL)allowInvalidCertificates
              clientHostname:(NSString *)clientHostname
{
  if ((self = [super init])) {
    _host = [host copy];
    _port = port;
    _security = security;
    _timeout = timeout;
    _allowInvalidCertificates = allowInvalidCertificates;
    _clientHostname = clientHostname.length ? [clientHostname copy] : @"localhost";
    _buffer = [NSMutableData data];
    _extensions = [NSSet set];
    _authMechanisms = [NSSet set];
  }
  return self;
}

#pragma mark - NSURLSession delegate (certificate handling)

- (void)handleChallenge:(NSURLAuthenticationChallenge *)challenge
      completionHandler:(void (^)(NSURLSessionAuthChallengeDisposition, NSURLCredential *_Nullable))completionHandler
{
  if (_allowInvalidCertificates &&
      [challenge.protectionSpace.authenticationMethod isEqualToString:NSURLAuthenticationMethodServerTrust] &&
      challenge.protectionSpace.serverTrust) {
    completionHandler(NSURLSessionAuthChallengeUseCredential,
                      [NSURLCredential credentialForTrust:challenge.protectionSpace.serverTrust]);
    return;
  }
  completionHandler(NSURLSessionAuthChallengePerformDefaultHandling, nil);
}

- (void)URLSession:(NSURLSession *)session
    didReceiveChallenge:(NSURLAuthenticationChallenge *)challenge
      completionHandler:(void (^)(NSURLSessionAuthChallengeDisposition, NSURLCredential *_Nullable))completionHandler
{
  [self handleChallenge:challenge completionHandler:completionHandler];
}

- (void)URLSession:(NSURLSession *)session
                   task:(NSURLSessionTask *)task
    didReceiveChallenge:(NSURLAuthenticationChallenge *)challenge
      completionHandler:(void (^)(NSURLSessionAuthChallengeDisposition, NSURLCredential *_Nullable))completionHandler
{
  [self handleChallenge:challenge completionHandler:completionHandler];
}

#pragma mark - Low-level I/O

- (BOOL)writeString:(NSString *)line error:(NSError **)error
{
  NSData *data = [[line stringByAppendingString:@"\r\n"] dataUsingEncoding:NSUTF8StringEncoding];
  return [self writeData:data error:error];
}

- (BOOL)writeData:(NSData *)data error:(NSError **)error
{
  __block NSError *writeError = nil;
  dispatch_semaphore_t sem = dispatch_semaphore_create(0);
  [_task writeData:data
           timeout:_timeout
 completionHandler:^(NSError *_Nullable e) {
   writeError = e;
   dispatch_semaphore_signal(sem);
 }];
  if (dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, (int64_t)((_timeout + 5) * NSEC_PER_SEC))) != 0) {
    if (error) *error = SMNMakeError(@"E_TIMEOUT", @"Timed out writing to the SMTP server");
    return NO;
  }
  if (writeError) {
    if (error) *error = SMNWrapNetworkError(writeError, @"Write failed");
    return NO;
  }
  return YES;
}

/// Reads one CRLF-terminated line (without the CRLF).
- (NSString *)readLine:(NSError **)error
{
  static const char crlf[] = {'\r', '\n'};
  NSData *sep = [NSData dataWithBytes:crlf length:2];
  while (YES) {
    NSRange r = [_buffer rangeOfData:sep options:0 range:NSMakeRange(0, _buffer.length)];
    if (r.location != NSNotFound) {
      NSData *lineData = [_buffer subdataWithRange:NSMakeRange(0, r.location)];
      [_buffer replaceBytesInRange:NSMakeRange(0, r.location + 2) withBytes:NULL length:0];
      NSString *line = [[NSString alloc] initWithData:lineData encoding:NSUTF8StringEncoding]
          ?: [[NSString alloc] initWithData:lineData encoding:NSISOLatin1StringEncoding];
      return line ?: @"";
    }

    __block NSData *chunk = nil;
    __block BOOL eof = NO;
    __block NSError *readError = nil;
    dispatch_semaphore_t sem = dispatch_semaphore_create(0);
    [_task readDataOfMinLength:1
                     maxLength:65536
                       timeout:_timeout
             completionHandler:^(NSData *_Nullable data, BOOL atEOF, NSError *_Nullable e) {
               chunk = data;
               eof = atEOF;
               readError = e;
               dispatch_semaphore_signal(sem);
             }];
    if (dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, (int64_t)((_timeout + 5) * NSEC_PER_SEC))) != 0) {
      if (error) *error = SMNMakeError(@"E_TIMEOUT", @"Timed out waiting for the SMTP server");
      return nil;
    }
    if (readError) {
      if (error) *error = SMNWrapNetworkError(readError, @"Connection failed");
      return nil;
    }
    if (chunk.length) [_buffer appendData:chunk];
    if (eof && !chunk.length) {
      if (error) *error = SMNMakeError(@"E_CONNECTION", @"The SMTP server closed the connection");
      return nil;
    }
  }
}

/// Reads a (possibly multi-line) reply. Returns the status code, or -1 on I/O error.
- (NSInteger)readReply:(NSArray<NSString *> **)outLines error:(NSError **)error
{
  NSMutableArray<NSString *> *lines = [NSMutableArray array];
  while (YES) {
    NSString *line = [self readLine:error];
    if (!line) return -1;
    if (line.length < 3) {
      if (error) *error = SMNMakeError(@"E_CONNECTION", [NSString stringWithFormat:@"Malformed SMTP reply: %@", line]);
      return -1;
    }
    [lines addObject:line.length > 4 ? [line substringFromIndex:4] : @""];
    BOOL more = line.length > 3 && [line characterAtIndex:3] == '-';
    if (!more) {
      if (outLines) *outLines = lines;
      return [[line substringToIndex:3] integerValue];
    }
  }
}

/// Sends a command and checks the reply code. `errorCode` is used for non-matching replies.
- (NSInteger)command:(nullable NSString *)cmd
              expect:(NSArray<NSNumber *> *)expected
           errorCode:(NSString *)errorCode
         displayName:(nullable NSString *)displayName
               lines:(NSArray<NSString *> **)outLines
               error:(NSError **)error
{
  if (cmd && ![self writeString:cmd error:error]) return -1;
  NSArray<NSString *> *lines = nil;
  NSInteger code = [self readReply:&lines error:error];
  if (code < 0) return -1;
  if (outLines) *outLines = lines;
  if (![expected containsObject:@(code)]) {
    NSString *label = displayName ?: (cmd ?: @"greeting");
    if (error)
      *error = SMNMakeError(errorCode, [NSString stringWithFormat:@"%@ failed: %ld %@", label, (long)code,
                                                                  [lines componentsJoinedByString:@" "]]);
    return -1;
  }
  return code;
}

#pragma mark - Session

- (BOOL)ehlo:(NSError **)error
{
  NSArray<NSString *> *lines = nil;
  NSString *cmd = [@"EHLO " stringByAppendingString:_clientHostname];
  NSError *ehloError = nil;
  if ([self command:cmd expect:@[ @250 ] errorCode:@"E_CONNECTION" displayName:@"EHLO" lines:&lines error:&ehloError] < 0) {
    // Fallback for very old servers. Only if the reply was a protocol error, not an I/O error.
    if ([ehloError.localizedDescription hasPrefix:@"EHLO failed"]) {
      _extensions = [NSSet set];
      _authMechanisms = [NSSet set];
      return [self command:[@"HELO " stringByAppendingString:_clientHostname]
                    expect:@[ @250 ] errorCode:@"E_CONNECTION" displayName:@"HELO" lines:NULL error:error] > 0;
    }
    if (error) *error = ehloError;
    return NO;
  }

  NSMutableSet *ext = [NSMutableSet set];
  NSMutableSet *auth = [NSMutableSet set];
  for (NSUInteger i = 1; i < lines.count; i++) { // first line is the server name
    NSString *l = [lines[i] uppercaseString];
    NSArray *parts = [l componentsSeparatedByCharactersInSet:[NSCharacterSet characterSetWithCharactersInString:@" ="]];
    if (!parts.count) continue;
    [ext addObject:parts[0]];
    if ([parts[0] isEqualToString:@"AUTH"]) {
      for (NSUInteger j = 1; j < parts.count; j++) {
        if ([parts[j] length]) [auth addObject:parts[j]];
      }
    }
  }
  _extensions = ext;
  _authMechanisms = auth;
  return YES;
}

- (BOOL)connect:(NSError **)error
{
  NSURLSessionConfiguration *config = [NSURLSessionConfiguration ephemeralSessionConfiguration];
  config.timeoutIntervalForRequest = _timeout;
  NSOperationQueue *queue = [[NSOperationQueue alloc] init];
  queue.maxConcurrentOperationCount = 1;
  _session = [NSURLSession sessionWithConfiguration:config delegate:self delegateQueue:queue];
  _task = [_session streamTaskWithHostName:_host port:_port];
  [_task resume];
  if (_security == SMNSecuritySSL) [_task startSecureConnection];
  _connected = YES;

  if ([self command:nil expect:@[ @220 ] errorCode:@"E_CONNECTION" displayName:@"Server greeting" lines:NULL error:error] < 0)
    return NO;
  if (![self ehlo:error]) return NO;

  if (_security == SMNSecuritySTARTTLS) {
    if (![_extensions containsObject:@"STARTTLS"]) {
      if (error) *error = SMNMakeError(@"E_TLS", @"The server does not support STARTTLS. Use security: 'ssl' (port 465) or 'none'.");
      return NO;
    }
    if ([self command:@"STARTTLS" expect:@[ @220 ] errorCode:@"E_TLS" displayName:nil lines:NULL error:error] < 0) return NO;
    [_buffer setLength:0];
    [_task startSecureConnection];
    if (![self ehlo:error]) return NO; // first TLS round-trip; certificate errors surface here
  }
  return YES;
}

- (BOOL)authenticateWithUsername:(NSString *)username
                        password:(NSString *)password
                          method:(NSString *)method
                           error:(NSError **)error
{
  NSString *m = method.lowercaseString;
  if ([m isEqualToString:@"auto"] || m.length == 0) {
    if ([_authMechanisms containsObject:@"PLAIN"]) m = @"plain";
    else if ([_authMechanisms containsObject:@"LOGIN"]) m = @"login";
    else if (_authMechanisms.count == 0) m = @"plain"; // server did not advertise; try PLAIN
    else {
      if (error)
        *error = SMNMakeError(@"E_AUTH", [NSString stringWithFormat:@"No supported AUTH mechanism. Server offers: %@",
                                                                     [_authMechanisms.allObjects componentsJoinedByString:@" "]]);
      return NO;
    }
  }

  if ([m isEqualToString:@"plain"]) {
    NSMutableData *raw = [NSMutableData data];
    const char nul = 0;
    [raw appendBytes:&nul length:1];
    [raw appendData:[username dataUsingEncoding:NSUTF8StringEncoding]];
    [raw appendBytes:&nul length:1];
    [raw appendData:[password dataUsingEncoding:NSUTF8StringEncoding]];
    NSString *token = [raw base64EncodedStringWithOptions:0];
    return [self command:[@"AUTH PLAIN " stringByAppendingString:token]
                  expect:@[ @235 ] errorCode:@"E_AUTH" displayName:@"AUTH PLAIN" lines:NULL error:error] > 0;
  }
  if ([m isEqualToString:@"login"]) {
    if ([self command:@"AUTH LOGIN" expect:@[ @334 ] errorCode:@"E_AUTH" displayName:nil lines:NULL error:error] < 0) return NO;
    if ([self command:SMNBase64(username) expect:@[ @334 ] errorCode:@"E_AUTH" displayName:@"AUTH LOGIN (username)" lines:NULL error:error] < 0) return NO;
    return [self command:SMNBase64(password) expect:@[ @235 ] errorCode:@"E_AUTH" displayName:@"AUTH LOGIN (password)" lines:NULL error:error] > 0;
  }
  if ([m isEqualToString:@"xoauth2"]) {
    NSString *token = SMNBase64([NSString stringWithFormat:@"user=%@\001auth=Bearer %@\001\001", username, password]);
    NSArray<NSString *> *lines = nil;
    NSInteger code = [self command:[@"AUTH XOAUTH2 " stringByAppendingString:token]
                            expect:@[ @235, @334 ] errorCode:@"E_AUTH" displayName:@"AUTH XOAUTH2" lines:&lines error:error];
    if (code == 334) {
      // Server sent a base64 JSON error; acknowledge it to get the final failure reply.
      NSString *detail = lines.firstObject ?: @"";
      NSData *d = [[NSData alloc] initWithBase64EncodedString:detail options:NSDataBase64DecodingIgnoreUnknownCharacters];
      NSString *decoded = d ? [[NSString alloc] initWithData:d encoding:NSUTF8StringEncoding] : detail;
      [self writeString:@"" error:NULL];
      [self readReply:NULL error:NULL];
      if (error) *error = SMNMakeError(@"E_AUTH", [NSString stringWithFormat:@"AUTH XOAUTH2 failed: %@", decoded ?: detail]);
      return NO;
    }
    return code > 0;
  }
  if (error) *error = SMNMakeError(@"E_INVALID_OPTIONS", [NSString stringWithFormat:@"Unknown authMethod: %@", method]);
  return NO;
}

- (BOOL)sendFrom:(NSString *)from
      recipients:(NSArray<NSString *> *)recipients
            data:(NSData *)data
           error:(NSError **)error
{
  NSString *mailFrom = [NSString stringWithFormat:@"MAIL FROM:<%@>", from];
  if ([self command:mailFrom expect:@[ @250 ] errorCode:@"E_SEND" displayName:@"MAIL FROM" lines:NULL error:error] < 0) return NO;

  for (NSString *rcpt in recipients) {
    NSString *cmd = [NSString stringWithFormat:@"RCPT TO:<%@>", rcpt];
    NSString *label = [NSString stringWithFormat:@"RCPT TO <%@>", rcpt];
    if ([self command:cmd expect:@[ @250, @251 ] errorCode:@"E_SEND" displayName:label lines:NULL error:error] < 0) return NO;
  }

  if ([self command:@"DATA" expect:@[ @354 ] errorCode:@"E_SEND" displayName:nil lines:NULL error:error] < 0) return NO;
  // `data` is dot-stuffed and ends with CRLF (see SMNMimeBuilder), so "." alone terminates it.
  if (![self writeData:data error:error]) return NO;
  return [self command:@"." expect:@[ @250 ] errorCode:@"E_SEND" displayName:@"End of DATA" lines:NULL error:error] > 0;
}

- (void)close
{
  if (_connected && _task.state == NSURLSessionTaskStateRunning) {
    // Best-effort QUIT with a short wait; ignore failures.
    NSTimeInterval saved = _timeout;
    _timeout = MIN(_timeout, 3);
    if ([self writeString:@"QUIT" error:NULL]) [self readReply:NULL error:NULL];
    _timeout = saved;
  }
  _connected = NO;
  [_task closeWrite];
  [_task cancel];
  [_session invalidateAndCancel];
  _task = nil;
  _session = nil;
}

- (void)dealloc
{
  [_session invalidateAndCancel];
}

@end
