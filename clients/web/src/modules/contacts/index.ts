export { ContactsPage } from '@web/modules/contacts/pages/ContactsPage';
export {
  useContactsQuery,
  useAddContactMutation,
  useRemoveContactMutation,
  useUserSearchQuery,
  contactsQueryKey,
} from '@web/modules/contacts/hooks/useContacts';
export { contactsService } from '@web/modules/contacts/services';
export type { ContactsService } from '@web/modules/contacts/services';
export type {
  ContactDto,
  AddContactRequest,
  AddContactResponse,
  UserSearchResultDto,
} from '@web/modules/contacts/types';
