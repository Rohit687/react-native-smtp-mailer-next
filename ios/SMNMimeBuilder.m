#import "SMNMimeBuilder.h"
#import "SMNSMTPClient.h"
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

static const NSDataBase64EncodingOptions kB64Lines =
    NSDataBase64Encoding76CharacterLineLength | NSDataBase64EncodingEndLineWithCarriageReturn |
    NSDataBase64EncodingEndLineWithLineFeed;

static BOOL SMNIsPlainASCII(NSString *s)
{
  for (NSUInteger i = 0; i < s.length; i++) {
    unichar c = [s characterAtIndex:i];
    if (c < 0x20 || c > 0x7E) return NO;
  }
  return YES;
}

/// RFC 2047 encoded-words, split on character boundaries so each word stays under 75 chars.
static NSString *SMNEncodeWords(NSString *s)
{
  NSMutableArray<NSString *> *words = [NSMutableArray array];
  NSMutableData *chunk = [NSMutableData data];
  void (^flush)(void) = ^{
    if (chunk.length) {
      [words addObject:[NSString stringWithFormat:@"=?UTF-8?B?%@?=", [chunk base64EncodedStringWithOptions:0]]];
      [chunk setLength:0];
    }
  };
  [s enumerateSubstringsInRange:NSMakeRange(0, s.length)
                        options:NSStringEnumerationByComposedCharacterSequences
                     usingBlock:^(NSString *ch, NSRange r, NSRange er, BOOL *stop) {
                       NSData *d = [ch dataUsingEncoding:NSUTF8StringEncoding];
                       if (chunk.length + d.length > 45) flush();
                       [chunk appendData:d];
                     }];
  flush();
  return [words componentsJoinedByString:@"\r\n "];
}

/// Header text: unchanged if printable ASCII, otherwise encoded-words.
static NSString *SMNHeaderText(NSString *s)
{
  return SMNIsPlainASCII(s) ? s : SMNEncodeWords(s);
}

static NSString *SMNFormatAddress(NSDictionary *a)
{
  NSString *address = a[@"address"];
  NSString *name = [a[@"name"] isKindOfClass:[NSString class]] ? a[@"name"] : nil;
  if (!name.length) return address;
  NSString *display;
  if (SMNIsPlainASCII(name)) {
    NSString *esc = [[name stringByReplacingOccurrencesOfString:@"\\" withString:@"\\\\"]
        stringByReplacingOccurrencesOfString:@"\""
                                  withString:@"\\\""];
    display = [NSString stringWithFormat:@"\"%@\"", esc];
  } else {
    display = SMNEncodeWords(name);
  }
  return [NSString stringWithFormat:@"%@ <%@>", display, address];
}

static NSString *SMNFormatAddressList(NSArray *list)
{
  NSMutableArray *parts = [NSMutableArray array];
  for (NSDictionary *a in list) [parts addObject:SMNFormatAddress(a)];
  return [parts componentsJoinedByString:@",\r\n "];
}

static NSString *SMNGuessMime(NSString *name)
{
  NSString *ext = name.pathExtension;
  if (ext.length) {
    UTType *type = [UTType typeWithFilenameExtension:ext];
    if (type.preferredMIMEType) return type.preferredMIMEType;
  }
  return @"application/octet-stream";
}

static NSString *SMNBoundary(void)
{
  return [NSString stringWithFormat:@"=_SMN_%@", [[NSUUID UUID].UUIDString stringByReplacingOccurrencesOfString:@"-" withString:@""]];
}

@implementation SMNMimeBuilder

+ (NSString *)textPart:(NSString *)text subtype:(NSString *)subtype
{
  NSData *d = [text dataUsingEncoding:NSUTF8StringEncoding] ?: [NSData data];
  return [NSString stringWithFormat:@"Content-Type: text/%@; charset=UTF-8\r\n"
                                     "Content-Transfer-Encoding: base64\r\n\r\n%@\r\n",
                                    subtype, [d base64EncodedStringWithOptions:kB64Lines]];
}

+ (NSData *)buildMessageFromOptions:(NSDictionary *)o messageId:(NSString **)outMessageId error:(NSError **)error
{
  NSDictionary *from = o[@"from"];
  NSString *fromAddress = from[@"address"];
  NSString *domain = [fromAddress componentsSeparatedByString:@"@"].lastObject ?: @"localhost";
  NSString *messageId = [NSString stringWithFormat:@"<%@@%@>", [NSUUID UUID].UUIDString.lowercaseString, domain];
  if (outMessageId) *outMessageId = messageId;

  NSDateFormatter *df = [[NSDateFormatter alloc] init];
  df.locale = [NSLocale localeWithLocaleIdentifier:@"en_US_POSIX"];
  df.dateFormat = @"EEE, dd MMM yyyy HH:mm:ss Z";

  NSMutableString *m = [NSMutableString string];
  [m appendFormat:@"Date: %@\r\n", [df stringFromDate:[NSDate date]]];
  [m appendFormat:@"From: %@\r\n", SMNFormatAddress(from)];
  NSArray *to = o[@"to"], *cc = o[@"cc"];
  if ([to isKindOfClass:[NSArray class]] && to.count) [m appendFormat:@"To: %@\r\n", SMNFormatAddressList(to)];
  if ([cc isKindOfClass:[NSArray class]] && cc.count) [m appendFormat:@"Cc: %@\r\n", SMNFormatAddressList(cc)];
  if (!to.count && !cc.count) [m appendString:@"To: undisclosed-recipients:;\r\n"];
  if ([o[@"replyTo"] isKindOfClass:[NSDictionary class]]) [m appendFormat:@"Reply-To: %@\r\n", SMNFormatAddress(o[@"replyTo"])];
  [m appendFormat:@"Subject: %@\r\n", SMNHeaderText(o[@"subject"] ?: @"")];
  [m appendFormat:@"Message-ID: %@\r\n", messageId];
  [m appendString:@"MIME-Version: 1.0\r\n"];
  [m appendString:@"X-Mailer: react-native-smtp-mailer-next\r\n"];
  NSDictionary *headers = o[@"headers"];
  if ([headers isKindOfClass:[NSDictionary class]]) {
    for (NSString *key in headers) [m appendFormat:@"%@: %@\r\n", key, SMNHeaderText([headers[key] description])];
  }

  NSString *text = [o[@"text"] isKindOfClass:[NSString class]] ? o[@"text"] : nil;
  NSString *html = [o[@"html"] isKindOfClass:[NSString class]] ? o[@"html"] : nil;

  // Body (single part or multipart/alternative), including its own Content-Type header.
  NSMutableString *body = [NSMutableString string];
  if (text && html) {
    NSString *b = SMNBoundary();
    [body appendFormat:@"Content-Type: multipart/alternative; boundary=\"%@\"\r\n\r\n", b];
    [body appendFormat:@"--%@\r\n%@", b, [self textPart:text subtype:@"plain"]];
    [body appendFormat:@"--%@\r\n%@", b, [self textPart:html subtype:@"html"]];
    [body appendFormat:@"--%@--\r\n", b];
  } else if (html) {
    [body appendString:[self textPart:html subtype:@"html"]];
  } else {
    [body appendString:[self textPart:text ?: @"" subtype:@"plain"]];
  }

  NSArray *attachments = [o[@"attachments"] isKindOfClass:[NSArray class]] ? o[@"attachments"] : @[];
  if (attachments.count == 0) {
    [m appendString:body];
  } else {
    NSString *b = SMNBoundary();
    [m appendFormat:@"Content-Type: multipart/mixed; boundary=\"%@\"\r\n\r\n", b];
    [m appendString:@"This is a multi-part message in MIME format.\r\n"];
    [m appendFormat:@"--%@\r\n%@", b, body];

    for (NSDictionary *a in attachments) {
      NSString *name = a[@"name"] ?: @"attachment";
      NSData *data = nil;
      if ([a[@"data"] isKindOfClass:[NSString class]]) {
        data = [[NSData alloc] initWithBase64EncodedString:a[@"data"] options:NSDataBase64DecodingIgnoreUnknownCharacters];
        if (!data) {
          if (error) *error = SMNMakeError(@"E_ATTACHMENT", [NSString stringWithFormat:@"Attachment \"%@\": invalid base64 data", name]);
          return nil;
        }
      } else {
        NSString *path = a[@"path"];
        if ([path hasPrefix:@"file://"]) path = [NSURL URLWithString:path].path ?: path;
        NSError *readError = nil;
        data = [NSData dataWithContentsOfFile:path options:NSDataReadingMappedIfSafe error:&readError];
        if (!data) {
          if (error)
            *error = SMNMakeError(@"E_ATTACHMENT", [NSString stringWithFormat:@"Attachment \"%@\": cannot read %@ (%@)", name, path,
                                                                                readError.localizedDescription]);
          return nil;
        }
      }
      NSString *mime = [a[@"mimeType"] isKindOfClass:[NSString class]] ? a[@"mimeType"] : SMNGuessMime(name);
      NSString *encName = SMNIsPlainASCII(name) ? name : SMNEncodeWords(name);
      [m appendFormat:@"--%@\r\n", b];
      [m appendFormat:@"Content-Type: %@; name=\"%@\"\r\n", mime, encName];
      [m appendString:@"Content-Transfer-Encoding: base64\r\n"];
      [m appendFormat:@"Content-Disposition: attachment; filename=\"%@\"\r\n\r\n", encName];
      [m appendString:[data base64EncodedStringWithOptions:kB64Lines]];
      [m appendString:@"\r\n"];
    }
    [m appendFormat:@"--%@--\r\n", b];
  }

  // Dot-stuffing (RFC 5321 §4.5.2). The message is pure ASCII at this point.
  NSString *stuffed = [m stringByReplacingOccurrencesOfString:@"\r\n." withString:@"\r\n.."];
  if ([stuffed hasPrefix:@"."]) stuffed = [@"." stringByAppendingString:stuffed];
  if (![stuffed hasSuffix:@"\r\n"]) stuffed = [stuffed stringByAppendingString:@"\r\n"];
  return [stuffed dataUsingEncoding:NSASCIIStringEncoding allowLossyConversion:YES];
}

@end
