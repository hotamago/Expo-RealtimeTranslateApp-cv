import React, { useRef } from 'react';
import { 
  StyleSheet, 
  View, 
  ScrollView, 
  TouchableOpacity, 
  ToastAndroid,
  Platform,
  Alert
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { IconSymbol } from '@/components/ui/IconSymbol';
import { ThemedText } from '@/components/ThemedText';
import { ThemedView } from '@/components/ThemedView';
import { useThemeColor } from '@/hooks/useThemeColor';

interface TextDisplayProps {
  title: string;
  text: string;
  editable?: boolean;
  onChangeText?: (text: string) => void;
}

export function TextDisplay({ title, text, editable = false, onChangeText }: TextDisplayProps) {
  const scrollViewRef = useRef<ScrollView>(null);
  const tintColor = useThemeColor({}, 'tint');

  const copyToClipboard = () => {
    Clipboard.setStringAsync(text);
    if (Platform.OS === 'android') {
      ToastAndroid.show('Text copied to clipboard', ToastAndroid.SHORT);
    } else {
      Alert.alert('Copied', 'Text copied to clipboard');
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <ThemedText style={styles.title}>{title}</ThemedText>
        {text.length > 0 && (
          <TouchableOpacity onPress={copyToClipboard} style={styles.copyButton}>
            <IconSymbol name="paperplane.fill" size={18} color={tintColor} />
            <ThemedText style={[styles.copyText, { color: tintColor }]}>Copy</ThemedText>
          </TouchableOpacity>
        )}
      </View>
      
      <ThemedView style={styles.textContainer}>
        <ScrollView
          ref={scrollViewRef}
          style={styles.scrollView}
          contentContainerStyle={styles.textContent}
          showsVerticalScrollIndicator={true}
          onContentSizeChange={() => {
            scrollViewRef.current?.scrollToEnd({ animated: true });
          }}
        >
          <ThemedText>{text || 'Waiting for speech...'}</ThemedText>
        </ScrollView>
      </ThemedView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: 16,
    flex: 1,
    borderRadius: 8,
    // backgroundColor: '#f0f0f0', // light grey background for the container
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  title: {
    fontWeight: '600',
    marginLeft: 10,
  },
  copyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 4,
    borderRadius: 4, // added for slightly rounded edges
    marginRight: 10,
  },
  copyText: {
    marginLeft: 4,
    fontSize: 14,
  },
  textContainer: {
    borderRadius: 8,
    flex: 1,
    padding: 12,
    borderColor: '#d0d0d0', // light grey border color
    borderWidth: 1, // light grey border width
  },
  scrollView: {
    flex: 1,
  },
  textContent: {
    paddingBottom: 8,
  }
});