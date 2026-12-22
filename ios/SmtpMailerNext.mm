#import "SmtpMailerNext.h"
#import "SMNMimeBuilder.h"
#import "SMNSMTPClient.h"

static SMNSecurity SMNParseSecurity(NSString *s)
{
  if ([s isEqualToString:@"ssl"]) return SMNSecuritySSL;
  if ([s isEqualToString:@"none"]) return SMNSecurityNone;
  return SMNSecuritySTARTTLS;
}

static NSArray<NSString *> *SMNAddresses(id list)
{
  NSMutableArray *out = [NSMutableArray array];
  if ([list isKindOfClass:[NSArray class]]) {
    for (NSDictionary *a in (NSArray *)list) {
      if ([a isKindOfClass:[NSDictionary class]] && [a[@"address"] isKindOfClass:[NSString class]]) {
        [out addObject:a[@"address"]];
      }
    }
  }
  return out;
}

@implementation SmtpMailerNext

+ (NSString *)moduleName
{
  return @"SmtpMailerNext";
}

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

/// Connects (and authenticates if credentials are present). Returns nil on failure.
- (SMNSMTPClient *)connectedClient:(NSDictionary *)o error:(NSError **)error
{
  SMNSMTPClient *client =
      [[SMNSMTPClient alloc] initWithHost:o[@"host"]
                                     port:[o[@"port"] integerValue]
                                 security:SMNParseSecurity(o[@"security"])
                                  timeout:MAX([o[@"timeout"] doubleValue] / 1000.0, 1.0)
                 allowInvalidCertificates:[o[@"allowInvalidCertificates"] boolValue]
                           clientHostname:o[@"clientHostname"] ?: @"localhost"];
  if (![client connect:error]) {
    [client close];
    return nil;
  }
  NSString *username = o[@"username"];
  if ([username isKindOfClass:[NSString class]] && username.length) {
    if (![client authenticateWithUsername:username
                                 password:o[@"password"] ?: @""
                                   method:o[@"authMethod"] ?: @"auto"
                                    error:error]) {
      [client close];
      return nil;
    }
  }
  return client;
}

static void SMNReject(RCTPromiseRejectBlock reject, NSError *error)
{
  NSString *code = error.userInfo[SMNErrorCodeKey] ?: @"E_UNKNOWN";
  reject(code, error.localizedDescription, error);
}

- (void)sendMail:(NSDictionary *)options resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    NSError *error = nil;
    NSString *messageId = nil;
    // Build first so attachment errors are reported before any network traffic.
    NSData *data = [SMNMimeBuilder buildMessageFromOptions:options messageId:&messageId error:&error];
    if (!data) return SMNReject(reject, error);

    NSMutableArray<NSString *> *recipients = [NSMutableArray array];
    [recipients addObjectsFromArray:SMNAddresses(options[@"to"])];
    [recipients addObjectsFromArray:SMNAddresses(options[@"cc"])];
    [recipients addObjectsFromArray:SMNAddresses(options[@"bcc"])];

    SMNSMTPClient *client = [self connectedClient:options error:&error];
    if (!client) return SMNReject(reject, error);

    BOOL ok = [client sendFrom:options[@"from"][@"address"] recipients:recipients data:data error:&error];
    [client close];
    if (!ok) return SMNReject(reject, error);
    resolve(@{@"messageId" : messageId, @"accepted" : recipients});
  });
}

- (void)verify:(NSDictionary *)options resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    NSError *error = nil;
    SMNSMTPClient *client = [self connectedClient:options error:&error];
    if (!client) return SMNReject(reject, error);
    [client close];
    resolve(@YES);
  });
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeSmtpMailerNextSpecJSI>(params);
}

@end
